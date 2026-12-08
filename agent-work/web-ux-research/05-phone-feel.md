# 05 · Phone and feel

Angle: touch use, responsiveness, polish, accessibility. Evidence: Playwright (Chrome, `hasTouch`, `isMobile`) at 360×740, 390×844, 430×932, 844×390 landscape, 820×1180 tablet, light and dark; 320×640; 200% zoom (195 CSS px); larger default font; mocked dropped stream; code in `web/`. Screenshots: `shots/phonefeel-*.png`. Read only: sessions opened by URL, nothing sent.

## 1. Verdict

The basics are sound and better than most web apps: every control has a 44 px hit box, safe-area insets are used everywhere, the composer and quick keys sit in the thumb zone, reduced motion is honoured, and contrast passes AA in almost every pair. The feel falls short of a native-grade phone app in four places: the inbox's inline answer card swallows the phone screen, the core "next request" loop and every list action live at the top edge, sheets do not behave like phone sheets (no back-gesture close, no drag except on one), and the app ignores the phone's own text size and has nothing to show when the network drops. None of this needs a new look; most of it is layout and behaviour.

## 2. Findings (ranked by impact)

**F1. The inline answer card fills the phone list.** One question card is 401 px tall at 390, 446 at 430, 466 at 360 (`phonefeel-360-list.png`, `phonefeel-390l-list.png`). At 360×740 only 2 sessions fit above the fold; at 390×844, 4 of 7. Option labels are cut to one line ("Stop, keep the mea…", "Build for Shopify, VTEX and Mag…"), so the user cannot judge the choice from the list and must open the chat anyway, where the same options show in full (`phonefeel-360-chat-q.png`). The typed-answer field has no border until focus (`app.css:368`), so "Type an answer" reads as a hint, not a field. The Claude app shows a request as a short row and asks the question inside the session (code.claude.com/docs/en/mobile: "Open a session in the app to … answer Claude's questions"). Why it matters: the list's job on a phone is triage; one card pushes the other five requests off screen.

**F2. The main loop is out of thumb reach.** In the list, Search, New, Notifications and the quota sit in the top band (`app.js:1264-1267`); in a session, the `?5 ›` next-request key and Search are top right, Back is top left (`phonefeel-390-chat-a.png`). On a 430 phone the top-right corner is the hardest spot to reach one-handed. The bottom dock is good (Mark read, Next step chip, composer, Send/Stop all at the bottom), but "go to the next request", the step the daily loop repeats most, is at the top. iOS HIG and Material both put frequent actions in a bottom bar or floating action; ChatGPT and Claude keep their composer and primary actions at the bottom.

**F3. Back does not close sheets; the grabber does not drag.** With the summary sheet open, the browser/gesture back left the session and returned to the list; same with the palette open (tested with `page.goBack()`). Sheets are not history entries (`openSheet`, `app.js:3367`). On Android the system back gesture, and on iOS the edge swipe, will therefore throw the user out of the session instead of closing the sheet. The summary sheet shows a grabber (`.card-sheet::before`, `app.css:794`) but a downward swipe did not close it; only the model sheet has swipe-down (`app.js:2098-2102`). HIG: "Include a grabber in a resizable sheet … Support swiping to dismiss" (developer.apple.com/design/human-interface-guidelines/sheets). Material bottom sheets close on back.

**F4. Fixed chrome eats the short screens.** Band + readout is 101 px and the dock 119 px at every size (`phonefeel-*-chat-*`). Visible transcript: 624 of 844 px (74%) at 390 portrait; 170 of 390 (44%) in landscape (`phonefeel-land-chat-r.png`); 260 of 480 (54%) with the keyboard up (`phonefeel-390-keyboard.png`). The keyboard state keeps the readout and the Mark read strip, which are not needed while typing. Landscape list shows 2 rows. Claude and ChatGPT collapse their header on scroll and drop secondary rows while the keyboard is open. Not verified on a real iOS keyboard: Playwright shrinks the layout viewport, while iOS Safari shrinks only the visual viewport; there is no `visualViewport` handling in `app.js`, so a real iPhone may behave differently.

**F5. Dropped connection: list survives, session goes blank, PWA has no offline shell.** With the stream cut, the list stays readable with a red dot and a red "Reconnecting · data from under 1m ago" line; New is disabled (`phonefeel-390-stale-list.png`). Good. But opening a session while the detail read fails shows only "Loading…" forever, no transcript, no reason, no retry (`phonefeel-390-stale-chat.png`; `loadDetail` silently `continue`s on error, `app.js:352`). The service worker caches nothing (`sw.js:1`), so launching the installed app without network shows the browser's error page (`ERR_INTERNET_DISCONNECTED`). The transient "Reconnecting" uses the error colour, which reads as a fault. The Claude and ChatGPT apps open to cached conversations and mark them stale. Chrome's offline emulation did not cut the localhost EventSource, so real Wi-Fi loss timing (10 s `STALE_MS`) is not verified.

**F6. Phone text size is ignored.** Every size is a fixed px token (`--t-md: 15px`, `app.css:12`). With Chrome's default font set to 24 px, titles stayed 15 px (`phonefeel-390-bigfont.png`). iOS Dynamic Type and Android font scale therefore do nothing; only pinch/browser zoom works. At 200% zoom (195 CSS px) the list overflows sideways (scrollWidth 273 > 195, `phonefeel-zoom200-list.png`) and the session title disappears entirely: the band shows `‹ ( ?5 › ⌕ ●` (`phonefeel-zoom200-chat.png`). At 320 px wide there is no overflow, so WCAG 1.4.10 reflow passes at its own threshold; the failure is for real users with large text.

**F7. Two sheet layout defects on a phone.** Help: in the touch variant the left column is squeezed letter by letter: "All / actio / ns", "An / opti / on" (`phonefeel-390-help.png`; `.keys li` uses `space-between` and the label column shrinks, `app.css:618`). New session: repo options are shrunk below their content, so the path line is cut by the next option ("/Users/manager/Code/agents/pi-agent-hub" loses its last line, `phonefeel-390-new.png`); likely cause: flex items in the `max-height` column `.repos` (`app.css:612`) shrink by default.

**F8. Press feedback is uneven.** Keycaps sink 1 px on `:active` (90 ms), which feels right. Session rows (`.row-main`), micro rows, tier heads and palette items have no pressed state, and the browser's default tap highlight (`rgba(51,181,229,0.4)`, Android blue) is not overridden, so a row tap flashes an off-palette blue box on Android and a grey box on iOS. No haptics (iOS Safari has no Vibration API anyway). Native lists show an instant row highlight in the app's own tone.

**F9. Contrast: three near-misses in light.** Ratios computed from the `:root` tokens:

| Pair (light) | Ratio | Where it shows |
|---|---|---|
| success `#3a7a26` on band / lcd / page | 3.75 / 3.78 / 4.32 | running glyph and `NOW` text in readout and rows (12–13 px) |
| warning `#875600` on band / lcd | 4.46 / 4.49 | `?5 ›` key in the band, request glyph in the readout |
| muted / accent / warning / error on plate or page | 5.1–6.8 | pass |

Dark passes everywhere (lowest: muted on key 4.76, error on key 4.74). Hairline rules are 1.1–1.7:1. Keycaps still read through their skirt, but the list's borderless typed field (F1) and disabled outline keys rely on rules alone (WCAG 1.4.11 wants 3:1 for an input's boundary).

**F10. Screen reader: good bones, a few gaps.** Present: `header`/`main`/`footer`/`aside` landmarks, one `h1`, tier `h2`s, turns as `<article>` with a hidden role label, named icon buttons ("Search", "New session", "6 needs you", "Back to inbox"), `role=status` on the connection dot. Gaps: in split view there are two `main` landmarks and two `h1`s (list and chat both render them); new agent turns and receipts are not in a live region, so a VoiceOver user is not told the agent replied; the summary and New session sheets put focus on the dialog box itself, Help on `body`. Not tested with real VoiceOver/TalkBack.

**F11. PWA details.** `display: standalone`, per-scheme `theme-color`, `apple-touch-icon` and a clear iOS "Add to Home Screen" guide in the bell sheet are all good. Gaps: icons are declared `"any maskable"` in one entry (Android crops a maskable icon; the two purposes should be separate files); manifest `background_color` is dark only, so a light-mode launch flashes dark; no `shortcuts` (e.g. "Next request"); no `apple-mobile-web-app-status-bar-style`.

**F12. Motion is quiet and correct, but screens jump.** Durations are 90–300 ms on one ease curve; `prefers-reduced-motion` zeroes them and stops the dots (`app.css:42, 838`). The phone palette opens with no animation. List → session → list is an instant swap with no direction cue; iOS and Android push/pop transitions tell the user where Back goes. Low impact; worth doing only with the View Transitions API and reduced-motion respected.

**F13. Gestures: almost none.** No swipe on rows, no long-press, no pull-to-refresh (not needed: the stream is live), swipe-down on one sheet only. Mail-style swipe actions are the phone norm for triage (Mark read, Archive), but they are also easy to trigger by accident; see Open questions.

**F14. Desktop keyboard is solid.** Tab order: side toggle → quota → Search → New → Notifications → tier keys → rows (`phonefeel-desk-focus.png`); the 2 px accent focus ring is visible on both schemes; the key footer and Help list every key. No skip link from the band to the open chat in split view.

## 3. Keep

- 44 px hit boxes everywhere, with small visible faces inside larger hit areas (`.filter-chip`, `.next-request`, `.undo-key::after`). This meets HIG's 44 pt default without visual bulk.
- The bottom dock: quick strip (Mark read, `Next: /execute`) above the composer, Send/Stop at the thumb. Enter inserts a newline on touch and sends on a hardware keyboard (`app.js:85`).
- Safe-area insets on band, dock, list, sheets; `viewport-fit=cover`; `100dvh`.
- The live connection dot plus "data from Nm ago": the list stays usable while stale, and write actions disable instead of failing.
- Reduced-motion and forced-colors blocks; one duration scale in tokens.
- The readout's measured drop order (`fitReadout`): state, context % and model never drop at 360.
- Full-height palette on a phone with a Close key; centred panel on tablet.
- The iOS push setup guide in the bell sheet.

## 4. Opportunities

1. **Compact request rows on a phone (S–M).** Show the question as a 2-line row with an Answer key (as the stale-state row already does, `phonefeel-390-stale-list.png`); keep the inline stepper for tablet and desktop, or expand one card at a time on tap. Decision: is answering from the list on a phone a must, or is "open and answer" acceptable?
2. **Bottom "next request" control (S).** Move `?N ›` into the dock strip or a floating key bottom right on phones; keep the band key from 760. Also consider a bottom bar on the list (Search, New) on phones. Decision: is a bottom bar acceptable in the "panel" look?
3. **Sheets as history entries (S).** Push a history state on `openSheet` and close on `popstate`, so system back closes the sheet first. Add drag-to-dismiss on every sheet with a grabber, or remove the grabber where there is no drag.
4. **Chrome that gives way (M).** On phones: hide the strip and collapse the readout while the composer has focus; collapse band+readout to one row on scroll in landscape. Use `visualViewport` to keep the dock above the iOS keyboard. Verify on a real iPhone.
5. **Offline and failed-read states (M).** Cache the app shell in `sw.js` and the last snapshot (and last-viewed transcripts) so the PWA opens to stale data with the dot red. Replace endless "Loading…" with a reason and a Retry key after a few seconds. Use muted or warning, not error, for "Reconnecting". Decision: may the web keep conversation text in Cache Storage on the phone? (AGENTS.md bars persisting previews in Hub state; this would be browser-side only.)
6. **Respect text size (M).** Move type tokens to `rem` and add `font: -apple-system-body` on `html` for iOS Dynamic Type; let the band title wrap to two lines or move the `?N` key below 300 px so the name never vanishes. Retest list overflow at 200%.
7. **Fix the two sheet defects (S).** Help: fixed-width or `flex: none` label column, or stack key over description on touch. New session: `flex-shrink: 0` on `.repos > .option`.
8. **Row press state (S).** `-webkit-tap-highlight-color: transparent` plus an `:active` plate on rows, micro rows, tier heads, palette items.
9. **Contrast tweaks (S).** Darken light `--success` to about `#2f6a1e` and light `--warning` slightly (about `#7d4f00`) to clear 4.5:1 on band and LCD. Give the list's typed field a visible rule at rest.
10. **Screen-reader polish (S).** One `main` in split view (make the side list a `nav`/`region`), `aria-live="polite"` on the newest agent turn and on receipts, focus the sheet's heading or first control on open.
11. **PWA manifest (S).** Separate `any` and `maskable` icons, a light `background_color` decision, a "Next request" shortcut.
12. **Push/pop transition (S, optional).** View Transitions slide for list ⇄ session, off under reduced motion.

## 5. Open questions

1. Should a phone answer requests from the list, or only triage there and answer inside the session?
2. Are swipe actions on rows wanted (e.g. swipe to Mark read)? They speed triage but risk accidental writes; the app has Undo for mark read, which makes it safer.
3. May the installed web app cache the last snapshot and transcripts on the device for offline reading?
4. Is a bottom bar or floating key acceptable in the "Panel and readout" look, or must every key stay in the band and dock?
5. Should the phone follow the system text size (Dynamic Type), accepting that rows grow and fewer sessions fit?

Not verified: real iOS Safari and Android Chrome (Playwright emulates Chromium only), real soft-keyboard and `visualViewport` behaviour, standalone mode, VoiceOver/TalkBack, haptics, real mobile-network latency. I could not use the Claude or ChatGPT mobile apps directly; comparisons rest on their public docs and platform guidelines.
