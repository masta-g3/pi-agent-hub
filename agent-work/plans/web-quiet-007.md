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

## Context files

Core:
- `web/app.css`: `:root` tokens (lines 1–45), 10 `var(--sans)` and 24 `var(--mono)` uses, type scale, `.md` prose rules.
- `web/app.js`: `ICONS` and `icon(name)` (~1152), `KIND_GLYPHS`, `STATUS_GLYPHS`, `LIST_MARKS`, `STEP_MARKS`, `FLEET`/title markers (22–41, ~600–640), `fitRows()` (~946), `fitReadout()` (~2163).
- `web/index.html`: stylesheet link, `theme-color` metas. `web/manifest.webmanifest`.
- `src/web/server.ts`: `STATIC_FILES` (~137), the snapshot key (~176), `WebServerDeps` (~41), CSP (~683). `src/web/run-web.ts`: deps wiring. `src/web/inbox.ts`: `fitStepper(…, unicode)` / `fitRun(…, unicode)` (~344–351), `InboxSnapshot` (~117).
- `src/tui/glyphs.ts`: `unicode`, `ascii`, `nerd`, `nerdIcons`; line 55 reads `process.env`.
- `src/tui/theme.ts`: `PiThemeFile` (72), `effectiveDashboardTheme()` (193), `loadGlobalThemeCatalog()` (136), `readGlobalPiThemeSetting()` (170), `parseAutomaticTheme()` (91), `hexRgb`/`mixRgb`/`luminance`/`rgbHex` (307–326), `readThemeJson()` (553). `src/core/config.ts`: `effectiveDashboardThemePreference()` (75).
- `scripts/web-check.mjs`: stub server (~110), the look check that pins palette hex values (~2581), icon checks that expect `svg` (~2751), contrast check, 44px, sideways and 200% text checks.
- Docs: `docs/STRUCTURE.md` Web page look, `docs/WEB.md`, `docs/CONFIG.md`, `docs/DEVELOPMENT.md`, `AGENTS.md` (the TUI Rules sentence on what the web shares).

Since these line numbers were taken, `main` gained PR #40 (`test-isolation-002`): `scripts/web-check.mjs` has 3 more lines near its top, so its line references here are 3 low; find each check by its name. That script now imports `dist/test/setup-env.js` first, which clears inherited Hub variables as `npm test` does. Two consequences for this ticket: `PI_AGENT_HUB_GLYPHS` never reaches the checks (the page uses the `nerd` table whatever the environment, so nothing may depend on it), and no check or test may read the machine's real Pi settings or theme files: browser checks get their theme only through the stub server's `theme` dep, and unit tests of the resolver use fixture themes in a temporary state directory.

Reference:
- `test/transcript.test.ts:181` ("the compiled module imports nothing"): the pattern for a core module the browser loads as is.
- Pi theme format: `/opt/homebrew/lib/node_modules/@earendil-works/pi-coding-agent/docs/themes.md` (`vars`, `colors`, `export.pageBg/cardBg/infoBg`).
- Fonts on this machine: `~/Library/Fonts/JetBrainsMonoNerdFontMono-{Regular,Medium,Bold,Italic}.ttf` (Nerd Fonts 3.5.0). Licence: SIL OFL 1.1, no reserved font name; the icon sets inside are MIT, CC BY 4.0 and Apache 2.0.

## Reuse

- The dashboard's theme resolution. `effectiveDashboardTheme()` (`src/tui/theme.ts:193–207`) mixes the setting lookup with a terminal's appearance; extract the appearance-independent part into one exported function (preference and Pi setting in, setting string out) that both callers use, so the web never rebuilds the precedence. The web then reuses `effectiveDashboardThemePreference()`, `parseAutomaticTheme()`, `loadGlobalThemeCatalog()` and the catalog's `sourcePath` reader. It never probes a terminal: a fixed setting names one theme, an automatic pair names two.
- `hexRgb`, `mixRgb`, `luminance`, `rgbHex` from `src/tui/theme.ts` (export them) for the web's colour maths, and `parseColor()` / `colorToHex()` from `@earendil-works/pi-tui` to read theme values. `src/core/stepper.ts` already imports that package at runtime on the web server's path, so this adds no dependency.
- The terminal's `nerd` and `nerdIcons` tables as the only icon source. They move to a pure module the browser can load, as `transcript.js` and `skill-reply.js` are served today.
- `STATIC_FILES` for the font files and the glyph module; the snapshot key for change detection. No new route style, no new dependency in `package.json`.
- The existing `:root` block stays as the fallback palette.

New pieces and why: `src/web/theme.ts` (the Pi theme has no web surfaces or contrast guarantees, so one mapper is needed); `scripts/build-web-fonts.sh` (a 2.5 MB font file per weight cannot ship; the script cuts each to the characters used, and runs only when the character list changes).

## Approach

### 1. Font

- `scripts/build-web-fonts.sh` runs `uv run --with fonttools --with brotli pyftsubset` over the four `NerdFontMono` files (the variant whose icons fit one cell) and writes `web/fonts/hub-mono-{400,500,700,400i}.v1.woff2`. Keep the font's whole stock text coverage (every character JetBrains Mono itself has); from the Nerd Font icon ranges keep only the private-use code points in the terminal's `nerd` and `nerdIcons` tables and in `webIcons`, listed in one text file beside the script. The `nerd` table also inherits plain Unicode marks from `unicode` (such as `↵`) that the source font lacks: those are not required in the font. The same file lists, separately, the stock Unicode marks the page itself prints; the page must not print an inherited mark that is absent from that list. Drop hinting, and drop the `liga` and `calt` features so no ligature can form anywhere. The script pins its inputs: Nerd Fonts 3.5.0, with each source file's SHA-256 checked before subsetting. Plan review measured about 247 KB for the four files this way; the target is under 300 KB. Before it writes, the script verifies each subset with fonttools and fails otherwise: no `liga` or `calt` feature remains, every listed private-use icon and every listed stock mark is in the cmap, and each icon's advance is one cell. Commit the outputs; `npm run build` never needs fonttools.
- A character the font does not have (other scripts, emoji) falls back to the system font through the `--mono` stack; the text is never changed. Say so in `docs/WEB.md`.
- `web/fonts/OFL.txt` (the JetBrains Mono licence text) and `web/fonts/NOTICE.md` (Nerd Fonts 3.5.0 and its icon sets with their licences). The package's `files` already includes `web`.
- `STATIC_FILES` gains the four fonts with `font/woff2` and `Cache-Control: public, max-age=31536000, immutable` (the version is in the file name; a rebuilt subset gets `v2`).
- `app.css`: four `@font-face` rules for family `Hub Mono` (500 covers 500–600), `font-display: swap`. `--mono: "Hub Mono", ui-monospace, "SF Mono", Menlo, monospace`. Remove `--sans` and point its ten users at `--mono`. Ligatures are off because the subset has no `liga` or `calt` feature, so `->` and `!=` read literally everywhere, including the 19 rules whose `font:` shorthand would reset a CSS ligature setting. `index.html` preloads the 400 and 700 files.
- Type scale, mono being wider: `--t-xs 0.72rem`, `--t-sm 0.78rem`, `--t-md 0.875rem`, `--t-lg 1rem`, `--t-title 1.125rem`, `--t-prose 0.84rem` (0.875rem from 760), `--lh-prose 1.6`; `--t-input` stays `1rem` (iOS zooms a smaller input). Prose keeps `--measure: 70ch`.
- The page measures text to fit rows and the readout. Run `fitRows()` and `fitReadout()` again when `document.fonts.ready` resolves, and on `document.fonts` `loadingdone`.

### 2. Icons

- Move the glyph tables to `src/core/glyph-sets.ts`: `unicode`, `ascii`, `nerd`, `nerdModelIcons`, `nerdIcons`, and a new `webIcons` (band and control icons from the same Octicons range the terminal uses: search, plus, bell, panel, back, close, chevrons). It imports nothing and reads no environment. `src/tui/glyphs.ts` re-exports them and keeps choosing the mode, so its 26 importers do not change. Add the "imports nothing" test for the compiled file. Serve it as `/glyph-sets.js`.
- `web/app.js` imports the sets and always uses `nerd` (the font is bundled, so `PI_AGENT_HUB_GLYPHS` does not apply to the page). `icon(name)` keeps its name and callers and returns a one-cell text span (`aria-hidden`) in place of an SVG. `KIND_GLYPHS`, `STATUS_GLYPHS`, `LIST_MARKS`, `STEP_MARKS` and the title markers read the `nerd` table; the literals go. The font lacks `⚑ ⧉ ⎇ ⇡ ↳ ◐ ✎ ★`, so each of these must come from the table (`requestReady`, `repos`, `worktree`, `worktreeMerge`, `subagents`, `waiting`, `note`, `favorite`), never as a literal.
- Server-fitted steppers: `src/web/inbox.ts` passes `nerd` in place of `unicode` in all three calls: `runParts()` and `fitRun()` (line 344) and `fitStepper()` (line 351). Plan review confirmed the width helper counts these icons as one cell.
- Marker literals outside the named maps also move to the table: the unread mark on a folded tier heading (`web/app.js:~1358`), `↳` on the readout and the subagent view (`~2125–2126`, `~2340`), and `⧉` on the summary's Where line (`~2851`). Grep the page for every non-ASCII literal and leave none that the bundled font lacks.
- Buttons keep their `aria-label`s and 44px boxes. No icon carries meaning alone where it did not before.

### 3. Theme

- `src/web/theme.ts`: `webTheme(file: PiThemeFile): WebPalette | undefined`, pure. An empty string is Pi's valid "terminal default" and counts as unset, so the next fallback in the table applies (the chosen theme leaves both `text` and `userMessageText` empty and gets its text colour from `vars.text`). Each other value is looked up through `vars` (a chain of at most 8 links) and then normalised with `parseColor()` and `colorToHex()` from `@earendil-works/pi-tui`, so `#rrggbb`, `#rgb`, `okhsl()`, `oklch()` and 256-colour indexes all resolve. A value the parser rejects, for a token the table needs, yields no palette. Pi's built-in `dark` and `light` keep the grey palette by name, as decided.
- A theme without an `export` block still works: derive the surfaces from `userMessageBg` as Pi's HTML export does (dark: page = base at 70% brightness, band = base at 85%; light: page = base at 96%, band = base).

| Web token | From the Pi theme | Guard |
|---|---|---|
| `--page` | `export.pageBg`, else derived from `userMessageBg` | required |
| `--band` | `export.cardBg` | under 1.05:1 against page: mix page 6% toward text |
| `--plate` | `toolPendingBg`, else `selectedBg` | under 1.05:1 against band: mix band 8% toward text |
| `--lcd` | page mixed 35% toward black (dark) or 6% toward black (light) | |
| `--text`, `--lcd-text` | `colors.text`, else `userMessageText`, else `vars.text`, else white or black by page luminance | 7:1 on page where reachable, else the better of white and black |
| `--muted` | `muted` | 4.5:1 on page, band, plate |
| `--rule` | `border` mixed 50% toward page | |
| `--edge`, `--key-skirt` | `border` | 3:1 on page, band, plate |
| `--accent` | `accent` | 4.5:1 on page, band, plate, lcd |
| `--on-accent` | page or text, whichever contrasts more with accent | 4.5:1 |
| `--success` `--warning` `--error` | same names | 4.5:1 on page, band, plate, lcd |
| `--you-wash` | `userMessageBg`, else accent mixed 85% toward page | text 4.5:1 |
| `--code` | plate | |

  Each token is adjusted against every surface it is drawn on, the same pairs the final validation uses: text, muted, accent and the three state colours on page, band, plate and lcd; text on `--you-wash`; `--on-accent` on `--accent` (all 4.5:1); `--edge` on page, band and plate (3:1). A failing colour mixes toward `--text` in 5% steps, at most 20, stopping early when a step no longer changes the rounded value. The finished palette is then validated against those pairs; one that still fails is dropped whole and the grey palette shows: never mix themed and grey tokens. `--warning-faint`, `--hover` and `--press` stay as `app.css` derives them; `--shadow` is the dark or light grey value by the palette's scheme. `color-scheme` follows page luminance.
- Delete `--warning-wash` and `--error-wash` from both `:root` blocks of `app.css`: nothing uses them. The existing check "muted on the readout, warning on its wash, and on-accent on accent…" (`scripts/web-check.mjs:~3677`) drops the `--warning` on `--warning-wash` pair and its name changes to match; its other two pairs stay.
- `webThemeCss()`: takes the setting from the shared lookup. A fixed theme gives one unconditional `:root { … }`. An automatic pair gives the dark theme under `@media (prefers-color-scheme: dark)` and the light one under `light`. No usable theme gives an empty sheet. Export `PiThemeFile` with an optional `export` block.
- Resolving: `run-web.ts` loads the catalog once and resolves the first sheet before the server listens. After that it re-reads the setting and only the selected theme file or pair, at most every 5 seconds (as the dashboard's theme loop does), and reloads the catalog only when the named theme is not in it. A resolve error keeps the last good sheet. An error on the first resolve (a throwing catalog or theme read) starts with the empty sheet, is logged once, and never stops the server from listening. It exposes `{ css, key }` (key: a short hash of the css).
- Serving: `GET /theme.css` (`text/css`, `no-cache`), linked in `index.html` after `app.css`, so the first paint has the theme and CSP stays `default-src 'self'`. The snapshot carries `look: key`; the stream already publishes whenever the snapshot's key changes (`src/web/server.ts:~607`), so a theme-only change reaches the page on the next refresh tick.
- Swapping on the page: add a second link to `/theme.css?v=<key>` and remove the old one only when the new one has loaded, so the page never flashes grey. Only the newest `look` commits: a sheet that finishes loading after a newer key arrived is discarded. Replace the two media-qualified `theme-color` metas with one, set from the computed `--band` after the sheet loads and again when the phone's light/dark setting changes. A colour-only swap does not re-run the row and readout fitting.
- `WebServerDeps.theme?: () => { css: string; key: string }`; absent means the empty sheet, so existing tests and the checks' stub keep working until they opt in.

### 4. Checks, docs

- Existing checks that pin the grey hex values, expect `svg` inside icon buttons, or read a literal mark are updated to the new source, keeping their intent. Known sites: `test/web-inbox.test.ts:~257–344` and `~678–695` (stepper marks), `scripts/web-check.mjs:~2581` (palette), `~2751` (svg icons), `~5047`, `~6541–6690` (marks). Use the shared glyph constants in those assertions, not pasted characters. The 200% text check's hard-coded `30px` (`~5973`) becomes a relative one (body size equals the root size times the token). The contrast check runs once on the grey palette and once on a themed one.
- `docs/STRUCTURE.md` Web page look (tokens, type, icons bullets), `docs/WEB.md` (one short section: the page follows your Pi theme and how to change it), `docs/CONFIG.md` (`dashboard.theme` and `themeSync` now also set the web's colours), `docs/DEVELOPMENT.md` (when and how to rebuild the fonts). `AGENTS.md`: the sentence that says the web shares only the dashboard's facts, precedence and colour roles now adds its theme, font and glyph table; approved with this plan.

Scope limits: no theme picker on the web; no per-session theme; no terminal behaviour change (the glyph tables only move files); no change to layout, rows, requests, turns or phone flow beyond what the wider font forces; the README images stay with `docs-002`.

## Implementation Phases

### Phase 1: Font

- [x] Failing web checks: (a) the title, a row's status line, a button, the readout and an agent reply paragraph all compute to family `Hub Mono`, after `document.fonts.load()` for each of the four faces they report `status === "loaded"`, and a measured string's advance differs from the same string in the fallback stack (`document.fonts.check()` alone can be true for a missing family); (b) no visible element on the list or a session computes to a family that starts with `-apple-system` or a generic sans; (c) each font file is served as `font/woff2` with an immutable cache header and the four total under 300 KB; (d) `->` and `!=` render as two separate glyphs in a reply paragraph and in a code block: the measured width equals two cells (the build script already refuses a subset that keeps `liga` or `calt`).
- [x] Write the character list and `scripts/build-web-fonts.sh`; build and commit the four files, `OFL.txt` and `NOTICE.md`.
- [x] `@font-face`, tokens, type scale, preload, ligatures, fitting after font load. Checks a–d pass.
- [x] The 44px, sideways-scroll and 200% text-size checks pass at 340–430 and 1440 with the new font.

### Phase 2: Icons

- [x] Failing tests: `src/core/glyph-sets.js` compiled imports nothing; `src/tui/glyphs.ts` still exports the same names and values (snapshot of keys per set); every private-use code point in `nerd`, `nerdIcons` and `webIcons` is in the character list file, and every table key the page draws resolves either to a listed private-use icon or to a listed stock mark.
- [x] Failing web checks: (e) a ready request, a waiting row, a worktree marker, a repo count and the band's search, new and bell each render a character from the `nerd`/`webIcons` tables, in an element whose computed family is `Hub Mono`, with a measured width of one cell (the build script guarantees the font holds that code point); (f) no icon button contains an `svg`; each keeps its accessible name; (g) a stepper row's nodes use the `nerd` step marks and still fit their row at 390.
- [x] Move the tables, serve `/glyph-sets.js`, switch the page and `inbox.ts`. Checks pass; `npm test` passes with no terminal fixture changed.

### Phase 3: Theme

- [x] Failing unit tests for `webTheme()` over four fixture themes written in the test (a dark hex theme shaped like `macbook-neo-citrus-dark`; a light hex theme; one whose `cardBg` equals `pageBg` and whose `error` is 3.1:1; one with `okhsl()` values): every guard in the table holds on the result; the weak tokens were adjusted, not dropped; a theme without `export` derives its surfaces from `userMessageBg`; `#rgb` and chained `vars` resolve; a theme that cannot pass a pair yields no palette at all, never a mix; the adjustment loop ends within its bound on a colour that rounding cannot move; the `okhsl` theme resolves through the parser; a theme with a value the parser rejects yields no palette; the built-in names keep the grey palette; an automatic pair yields both media blocks; the fixed theme's sheet is unconditional.
- [x] Failing web checks with the stub's `theme` dep: (h) with a themed sheet, computed `--page`, `--accent` and the band's background are the theme's, in both a light and a dark `colorScheme` context; (i) with no theme the grey palette shows; (j) changing the stub's theme changes the page's colours and the single `theme-color` meta without a reload, the list keeps its scroll position, and at no frame between does the page show the grey palette (hold the new sheet's response and assert the old colours stay); two theme changes in a row with the first sheet's response held leave the second one's colours; flipping the emulated light/dark setting under an automatic pair updates `theme-color`; (k) the contrast pairs pass on the themed palette; (l) `/theme.css` is served `no-cache` and the CSP header is unchanged.
- [x] Failing test: a theme source that throws on the first resolve still lets the server listen and serves an empty `/theme.css`.
- [x] `src/web/theme.ts`, `/theme.css`, `run-web.ts` wiring, snapshot `look`, the link swap. Tests and checks pass.

### Phase 4: Look

- [x] Extend the screenshot checks with a themed run. View list, session, palette, board, Usage, New session and Help at 390 and 1440 under the dark fixture and the light fixture, and the grey fallback at 390. Compare with the three mock boards. Fix what the boards did not show: headings and icons the mock left in sans or SVG, icon size and baseline against text, cut titles, the readout, meters, code blocks inside mono prose (they need a visible tint now that prose is mono too).
- [x] Keep at most 8 images at 1x in `agent-work/tickets/web-quiet-007/shots/`.
- [x] Docs. `npm test`, then `npm run test:web`, one after the other.

## Acceptance Criteria

- [x] Every text on the web page, agent replies included, is set in the bundled JetBrains Mono Nerd Font; the page loads no font from outside Hub. (a, b, c)
- [x] State, request, step, worktree, repo and subagent marks and the band icons are the terminal's Nerd Font icons, and each renders from the bundled font. (e, f, g)
- [x] With a readable Pi theme set, the web's surfaces, text, accent and state colours come from that theme, in both phone light and dark settings; an automatic pair follows the phone's setting. (h)
- [x] With Pi's built-in theme, or a theme the web cannot read, the web shows today's grey palette. (i, unit tests)
- [x] Changing the Pi theme changes the open web page within about 5 seconds, without a reload. (j)
- [x] Under every fixture theme, text, muted text, accent and state colours meet 4.5:1 and control borders 3:1 on the surfaces they sit on. (unit tests, k)
- [x] The terminal dashboard draws exactly what it drew before. (`npm test` with no terminal fixture changed)
- [x] Usage is at most 1100 points wide and centred, and the Inbox fills the window from 760 to 899 points; a session keeps its 720-point column. (the two `widths:` checks)
- [x] `npm test` and `npm run test:web` pass; the 44px, sideways-scroll and 200% text-size checks pass with the new font.

## Not verifiable here

Real iPhone rendering of the font and icons (Chrome emulation only), how the theme looks under themes other than the fixtures, and how text in scripts the font lacks looks beside it in the fallback font. Record both as pending in the plan's Execution Notes, not as passed.

## Execution Notes

Baseline (before any change, on `9c91024`): `npm test` 2151 pass. `npm run test:web` 233 pass, 1 fail: "the direct keys R g r f F d z…", which passed 5 of 5 alone. It failed the same way once more in a full run during Phase 1.

Phase 1 (font):
- The four subsets weigh 221 KB together and hold 1,688 characters each: JetBrains Mono's whole stock coverage plus 72 listed icons.
- The source font draws its ligatures through `calt` only (it has no `liga`); the script drops `calt`, `liga` and `dlig`. `fonttools` and `brotli` are pinned in the script.
- The ligature check compares pixels, not widths: a ligature in a mono face still fills two cells, so the planned width test could not fail. Checked once against the uncut font, where it does fail.
- `scripts/web-font-chars.txt` also lists seven icons the web will draw in Phase 2 (`webIcons`), so the fonts are built once.
- Three existing checks raced and the font change exposed them; each fix is in the check, and the page is unchanged: `filled()` now waits for running transitions (it read Send's fill mid-fade, also on the old page files); the narrow-readout check waits for the band the tablet step rebuilds; the gutter-mark and 200% text checks compare with the text size, not with fixed pixels.

Phase 2 (icons):
- The five glyph tables moved to `src/core/glyph-sets.ts` unchanged; a test pins each by hash, taken on `main` before the move. `src/tui/glyphs.ts` keeps the mode choice and re-exports them, so no importer changed.
- `icon(name)` returns a span whose glyph CSS draws from `data-icon` (`.icon::before`), not a text node as planned. A control's own text, a copy and `textContent` then hold no icon character, and the checks that read heading and button text stayed as they were.
- Marks that carry meaning inside a line (state, request, step, worktree, repo count, subagents, unread) are text from the `nerd` table. `LIST_MARKS` now mirrors the terminal's `LENS_MARKS` keys; the Where rail keeps its filled dot for the active step (`nerd.running`).
- 40 lines of existing checks and 10 of `test/web-inbox.test.ts` now read their marks from the table. No terminal test or fixture changed.

Phase 3 (theme):
- `webTheme()` gives a readable palette for all 25 theme files on the maintainer's machine; none falls back. Control edges are lifted in every one of them, since no theme's `border` reaches 3:1 on all three surfaces.
- `dashboardThemeSetting()` is the shared setting lookup, cut out of `effectiveDashboardTheme()`; the dashboard's behaviour and tests are unchanged.
- The sheet names itself with `--look`, so the page knows which theme it shows without a second request. The snapshot carries `look` only when the server has a theme source.
- The schema-valid Pi theme builder moved from `test/dashboard-theme.test.ts` to `test/fixtures/pi-theme.ts`, shared with the new web theme test.

Phase 4 (look):
- A Nerd Font icon's drawing fills about 60% of its font size, so the first render drew every icon too small. `.icon` now sets 1.5 times `--glyph`, and state and request marks sit one type step above the text beside them.
- The maintainer's Pi theme changed to `catppuccin-mocha` during the work. Its panels step darker than its page, and the readout came out lighter than the plate. The readout is now derived from the darkest of the three surfaces, with a test; all 25 theme files on the machine still give a palette.
- The palette's placeholder is now `Session, action or filter`: the longer text was cut at 390 in the wider font.
- `theme screenshots` is a new screenshot check (12 screens under a dark and a light fixture theme, and the list under the page's own palette). The 8 kept images are in `agent-work/tickets/web-quiet-007/shots/`; one is the desktop list under the real `catppuccin-mocha` file.
- Final runs on the finished code, one after the other: `npm test` 2167 pass; `npm run test:web` 246 checks pass.

Scope addition (side margins):
- `--column-usage: 1100px` for `#app:has(> .usage)`, and no `--column` cap on `#app:has(> .list)` below 900. Two `widths:` checks, written first and seen failing (Usage 720 wide with 360-point margins at 1440; the list 720 wide at 760). `theme screenshots` gained the list at 820.
- Not changed: the Spend bars keep their 14px cap, so on the wider column they sit at the left of their row.

Scope addition (session text size, maintainer after trying the installed build: "the session font is a bit too small, mainly the main body"):
- `--t-prose` is 15px on a phone and 16px from 760 (it was 13.4 and 14); a request card's text takes the same size; code blocks and tables are 0.9em of the prose they sit in. The reply box, the readout, the bands and the list are unchanged. One `type:` check, written first and seen failing at 13.44px.
- Cost: a reply line holds about 39 characters at 390 points, where it held about 44 (computed from the 0.6em cell over a 358-point line, not measured in a browser).
- The installed copy was replaced by a build of `main` twice during this work (21:42 and 21:51, by another session; not identified). The maintainer's size comment may have been made on either build. Reinstalled from `03c3b12` afterwards.

Not verified:
- **Real iPhone**: the font, the icons and the theme were checked in Chrome with touch emulation only.
- **Themes other than the fixtures**: every theme file on the machine yields a palette that passes the contrast pairs, but only the two citrus fixtures and `catppuccin-mocha` were looked at.
- **Other scripts**: text the font lacks falls to the system's mono face; how that looks beside Hub Mono was not viewed.
- **The 5 seconds, end to end**: the theme source re-resolving on its timer and the page swapping on a changed key are each tested; the whole path was not timed on a running `pi-hub web`.

## Discovered Work

- `web-037` Direct keys flake: the web check "the direct keys R g r f F d z…" fails now and then in full runs (at baseline too) and passes alone. Likely cause, not verified: after the check jumps the page clock ten minutes, the page's one-second connection watch can mark the page stale for a moment, and the next key press is then refused.

## Reflection Candidates

- Help's touch list still says "A tier mark under the title bar · Jump to that tier" (`web/app.js`), but ticket 002 replaced the marks with labelled counts. Stale wording from before this ticket; not changed here.
- Checks that read a control's fill or a row's geometry right after a render can race a CSS transition or a rebuilt band (three such checks failed once the font changed timing). `docs/DEVELOPMENT.md` could say: wait for running transitions and for the rebuilt node before measuring.

- `AGENTS.md` TUI Rules sentence on what the web shares with the dashboard; `docs/STRUCTURE.md` Web page look; `docs/WEB.md`; `docs/CONFIG.md`; `docs/DEVELOPMENT.md` (font rebuild).
