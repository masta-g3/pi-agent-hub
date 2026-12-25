# Web theme picker

**Feature:** web-next-008 → Web theme picker
**Session:** 01a29f9d-23a9-752c-9e10-eb25288429fc (parent orchestrator)
**Worktree:** the ticket's own Rules worktree, branch `web-next-008`
**Start branch:** web-next-integration
**PR target:** web-next-integration

## Behaviour

**Theme…** in All actions, and in the menu behind the bell, opens the picker:

```text
Theme
  [x] Same theme in Pi and all sessions
  ( ) Automatic    Light [ catppuccin-latte ]  Dark [ catppuccin-mocha ]
  (•) catppuccin-latte      ▪▪▪▪▪
  ( ) catppuccin-mocha      ▪▪▪▪▪
  ( ) nord                  ▪▪▪▪▪
                     Cancel   [ Use theme ]
```

- Every row shows the theme's name and small colour marks from its own web palette.
- Selecting a row previews it at once, on this page only. Cancel, Esc, Back and a closed page return to the saved theme. **Use theme** saves it.
- The saved choice is the terminal picker's setting: the dashboard, the web on every device and, with the sync choice on, Pi and its sessions follow.
- The same choices as the terminal picker: a named theme, Automatic with a light and a dark theme, and the sync switch. A choice made in the terminal shows here.
- A theme that the web cannot show with enough contrast says that the web keeps its own colours for it.
- On a phone the preview must be visible: the sheet leaves part of the page in view.

## Corrections from the plan review

These win over the rest of the plan. Each one needs a test.

- **A failed save is half-saved today:** `persistDashboardThemeSelection()` writes Pi's theme first, then Hub's, and a test pins "Pi default changed; Hub preference not saved". Read Pi's old setting first and restore it when the second write fails, on both surfaces; update that test. A failed publish counts as saved, with a note.
- **Tests and the disposable proof set both** `PI_CODING_AGENT_DIR` and `PI_AGENT_HUB_DIR` to temporary folders: `saveGlobalPiTheme()` writes under the first one, which is the maintainer's real Pi setting.
- **Status bars in pins:** only the dashboard knows which sessions are pinned. From the web, use a "leave visibility alone" value that omits tmux's `status` option.
- **After a save** wait for a theme read already in flight, then run a new one.
- **Built-in `dark` and `light`** have no web palette: their rows say that the web keeps its own colours.
- Owns `openSheet()` and `renderSettings()` changes. Plain `.btn`, no new button style.

## Decisions

- One save path. Move the terminal's apply steps (`src/app/run-tui.ts` near `applyDashboardTheme`, `saveGlobalPiTheme`, `publishThemeCommand`, chrome of live sessions) into a shared function in `src/app/` that both call. Same order, same rollback on failure.
- The server lists only catalog themes and accepts only names it listed. The preview sheet of one theme comes from a read-only route built by `webTheme()`; previews never write anything.
- The page's normal theme refresh must not undo a preview while the picker is open.
- After a save the server resolves the theme at once, so this page and others change without waiting.
- Tests never write the real Pi settings: use temporary directories.

## Context files

**Core:** `src/web/theme.ts`, `src/web/server.ts`, `src/web/run-web.ts`, `src/web/commands.ts`, `src/app/run-tui.ts`, a shared module in `src/app/`, `web/app.js` (theme sheet refresh, All actions, bell menu), `web/app.css`, tests, `scripts/web-check.mjs`.
**Reference:** `src/tui/theme-dialog.ts` (choices and words), `src/tui/theme.ts` (catalog, preference), `src/core/theme-command.ts`, `docs/CONFIG.md` theme section.

## Implementation Phases

### Phase 1: Saving
- [ ] Add failing tests for the shared save: named, automatic, sync on and off, failure and rollback.
- [ ] Move the terminal's save into the shared function without a change in behaviour.
- [ ] Add the list, preview and save routes with their refusals.

### Phase 2: Picker
- [ ] Add failing checks: preview, cancel, save, keyboard, a change made elsewhere while open.
- [ ] Build the picker for phone and desktop.
- [ ] Check every installed theme's preview for contrast, and one that cannot be shown.

### Phase 3: Finish
- [ ] Prove in a disposable Hub directory that web and terminal read the same saved choice.
- [ ] Update the docs and Help. Run `npm test`, then the full web checks.

## Acceptance Criteria

- [ ] A theme chosen on the web shows on the web, in the dashboard and, with sync on, in Pi and its sessions; a terminal choice shows on the web.
- [ ] Preview changes only the page that previews, and every way out except Use theme restores the saved look.
- [ ] A failed save changes nothing and says why.
- [ ] The terminal picker behaves as before.
- [ ] `npm test` and the browser checks pass.

## Discovered Work

## Reflection Candidates
