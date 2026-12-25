# Web theme picker

**Feature:** web-next-008 → Web theme picker
**Branch:** `web-next-008`, PR target `web-next-integration`

**Theme…** on the web has the terminal picker's choices and saves the same setting: the dashboard, the web on every device and, with the sync choice on, Pi and its sessions follow. Covers web-038.

## Decisions

- **One save:** `saveDashboardTheme()` in `src/app/save-theme.ts` serves both pickers, under one lock, so two saves follow one another. When Hub's write fails, Pi's old setting is put back. When only the request to running sessions fails, the theme is saved, with a note.
- **Status bars:** only the dashboard knows its pins, so a web save leaves tmux's `status` option alone.
- **Preview** is one page's own stylesheet beside the saved ones, which are switched off and still follow a theme saved elsewhere. Every way out except **Use theme** goes back, also offline. After a save the preview stays until the saved sheet has loaded.
- **A theme saved elsewhere** moves an open picker only while nothing in it was touched. Choices are locked while a save runs.
- **Only installed themes** can be previewed or saved, checked again on each request. A theme without a web palette says that the web keeps its own colours.
- **Dashboard:** its refresh loop compares a read with the theme on screen, and it reads the installed themes again when the picker opens and once for an unknown name. Before, it could stay on the old theme or turn `dark` after a web save.
- `t` opens the picker, as in the terminal. Theme… is a page entry like Board and Usage, so `src/web/commands.ts` did not change.

**Accepted limit:** a saved theme that is missing and installed later shows in the dashboard only after its picker opens or it restarts.

## Validation

- After merging 006 and 007: `npm test` 2470 pass; full web checks 486/486.
- Disposable Hub with a real web server, dashboard and Pi session: saves from both surfaces, Hub only, an automatic pair, a failed write (files identical), a hidden status bar, simultaneous saves, and a theme installed later.
- All 25 installed themes with a web palette read at 4.5:1 in the page. Screenshots at 390, 820 and 1440 in catppuccin-latte and mocha.
- code-critic, two passes: two issues, both fixed. docs-critic: no issues.

## Discovered Work

None.
