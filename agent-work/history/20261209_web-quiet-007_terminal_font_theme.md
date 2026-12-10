**Feature:** web-quiet-007 → Terminal font theme
**Session:** 01a24ee6-f56b-75fa-83cc-45a23f391b40
**Worktree:** `/Users/manager/.local/share/agent-worktrees/web-quiet-007-40c50241345b/pi-agent-hub`, branch `web-quiet-007` (record: `/Users/manager/.local/share/agent-worktrees/web-quiet-007-40c50241345b/worktree.json`)
**Start branch:** `main`
**PR target:** `main`

# Terminal font theme

The web page takes the terminal dashboard's personality: its font, its icons and its colours. Follows the web-quiet epic (`agent-work/plans/web-quiet-000.md`); this ticket replaces that doc's type and palette decisions where they differ.

Mock boards the maintainer chose from (live sessions, 2026-12-08): `agent-work/tickets/web-quiet-007/mock/font-compare-list.png` (option C), `font-session-compare.png` (option C3), `theme-desk-session.png`. Where this plan and the boards differ on a visual value, the boards win; on behaviour, the plan wins.

## Confirmed decisions

- **Font:** JetBrains Mono Nerd Font for every text on the page, agent replies included (board option C3). No sans face remains.
- **Colours:** the web follows the Pi theme the dashboard uses, whatever the phone's light/dark setting. With an automatic light/dark pair, the phone's setting picks from the pair. With Pi's built-in `dark`/`light`, or a theme the web cannot read, the web keeps today's grey palette.
- **Icons:** all of the terminal's Nerd Font icons: state and request marks, step nodes, worktree and subagent marks, and the band's search, new and bell.
- **Delivery:** worktree and one PR to `main`. Nothing is installed until the maintainer says so.
- **Scope addition (maintainer, 2026-12-08, after trying the installed build):** side margins. Usage becomes one column up to 1100 points, centred; the Inbox fills the window between 760 and 900 points. Same branch and PR.
- **Approved:** the maintainer approved this plan and its acceptance criteria on 2026-12-08, after three plan-critic passes.

## Outcome

```text
before                                  after
system sans + grey palette              Hub Mono (bundled JetBrains Mono NF subset)
drawn SVG band icons, ⚑ ◐ ⧉ text marks  the terminal's Nerd Font icons
fixed :root colours in app.css          /theme.css from the Pi theme, grey as fallback
```

## What shipped

- **Font:** `Hub Mono`, four woff2 subsets of JetBrains Mono Nerd Font Mono 3.5.0 (`web/fonts/hub-mono-{400,500,700,400i}.v1.woff2`, 221 KB), built by `scripts/build-web-fonts.sh` from `scripts/web-font-chars.txt` (pinned hashes; drops `calt/liga/dlig`; verifies cmap and one-cell icons). Served immutable via `STATIC_FILES`. `--sans` removed; mono type scale; rows and readout refit after the font loads. Licences in `web/fonts/NOTICE.md`, `OFL.txt`, `Apache-2.0.txt`.
- **Icons:** glyph tables moved to `src/core/glyph-sets.ts` (plus `webIcons`), re-exported by `src/tui/glyphs.ts` and pinned by hash; served as `/glyph-sets.js`. The page always draws the `nerd` set; `icon(name)` is a span drawn from `data-icon` by CSS. `src/web/inbox.ts` fits steppers with `nerd`.
- **Theme:** `src/web/theme.ts` (`webTheme`, `webThemeSheet`, `startWebTheme`) maps the dashboard's Pi theme to the page's tokens with contrast lifting (4.5:1 text, 3:1 edges) and whole-palette fallback to the grey palette; built-in `dark`/`light` keep grey; automatic pairs follow the device. `dashboardThemeSetting()` shared with the dashboard. `/theme.css` (refuses a stale `?v=` key), snapshot `look`, page `syncLook()` swaps without flashing and retries on the keep-alive.
- **Layout additions (maintainer):** Usage one column up to 1100 px; Inbox fills the window from 760 to 899; session prose 15 px (16 from 760), request text the same, code and tables 0.9em; reply box unchanged.
- **Checks:** font, icon, theme, contrast, widths, text-size web checks and unit tests; `theme screenshots` (8 kept in `agent-work/tickets/web-quiet-007/shots/`). Final: `npm test` 2169 pass, `npm run test:web` 250 pass.

## Notes

- A ligature check must compare pixels: a mono ligature keeps the two-cell width.
- Nerd Font icon drawings fill about 60% of the em, so `.icon` is 1.5 × `--glyph`.
- The readout derives from the darkest surface (catppuccin-mocha's panels step darker than its page).
- Review fixed: missing icon-set licence notices; a theme-swap race (B→C→B); no retry after a failed theme load. Deferred: an automatic pair with two missing themes reloads the catalog each 5-s tick.
- Reflection: two sentences in `docs/DEVELOPMENT.md` (wait for transitions/rebuilt nodes before measuring; new icon set needs its notice). Stale Help line reworded at commit.
- Not verified: real iPhone, themes beyond the fixtures and catppuccin-mocha by eye, fallback scripts, the 5-s path end to end on a live server.
- Discovered: `web-037` direct-keys check flake.
