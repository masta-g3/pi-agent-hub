**Feature:** web-parity-001 → Answer reply keys
**Session:** 01a22186-9ba2-755e-a20a-323670012b7e (orchestrator)
**Worktree:** set by the orchestrator at launch (branch `web-parity-001`)
**Start branch:** `web-parity-integration`
**PR target:** `web-parity-integration` (the epic's draft PR targets `main`)

# Answer reply keys

Give the web app the dashboard's keys for answering and replying, and fix the small frictions that need no layout change. Parity map rows A1 to A6, A12, A16, A17.

Epic doc: `agent-work/plans/web-parity-000.md`. Mockups (approved): `agent-work/decks/web-parity-mockups.html`. Design spec: `agent-work/tickets/web-parity/design-spec.md`. Parity map: `agent-work/tickets/web-parity/parity-map.md`. Web design rules: `docs/STRUCTURE.md` "Web page look". Check rules: `docs/DEVELOPMENT.md` "Phone inbox checks" (real `press()` for dock buttons; bridge fields through `requestSessionInteraction`).

## Outcome

Done. Parity map rows A1–A6, A12, A16, A17. Every acceptance criterion passed; no file under `src/tui/` changed; no new dependency.

- **Answer keys:** `answerKeys()` in `web/app.js` serves the list stepper and the chat form (`[data-answer]`; the chat Send is inside the boundary). `1`–`9` act as a tap, `←`/`→` change question, `t` typed answer, `n` note, `Esc` leaves the field, then the card. Fine pointers only for letters, digits and arrows; Tab, Space and Enter on a control stay native. Enter sends from the typed answer, or from Send once every question has an answer; a completing single choice moves focus to Send. Repeats of Enter, Space and digits are dropped on the card's controls, so a held key never sends. Global keys (including `⌘K`/`⌘B`) do nothing inside the card.
- **Notes and hints:** the list stepper has the chat form's per-question note (`noteControl()`, 8,192 units), never an answer. `hint()` keycaps show on fine pointers only, with reserved space.
- **Reply box:** on fine pointers `↑`/`↓`/`Tab`/`Enter`/`Esc` drive skill completion (the next Enter sends); with an empty focused box `←`/`→` pick a step chip and Enter sends it as its skill, with a key line under the box. `Ctrl+U` clears; touch gets a × "Clear text" control. Busy placeholder: "Steer now, or Queue for later".
- **Help and `a`:** `?` opens a grouped Help sheet (Find, Session, Answer, Reply), keys right-aligned; on touch it lists controls; the bell sheet has a Help button. `a` clicks the enabled Mark read chip.
- **Repositories:** `distinctDirectories()` in `src/web/run-web.ts` keeps one entry per real directory in first-spelling order; unresolvable paths (`ENOENT`, `ENOTDIR`, `EACCES`, `ELOOP`) stand for themselves. Unit test `test/run-web.test.ts`.
- **Checks:** new browser checks in `scripts/web-check.mjs` for every behaviour above, including a real held-Enter key that fails without the repeat guard.
- **Review fixes (code-critic, two passes):** held-key send, chat Send outside the guard, stale step hint after a send, focus lost on rebuild/send/rejection, offscreen highlight, repo picker failure on unresolvable paths.
- **Docs:** `docs/FEATURES.md` (web answer keys, Enter sends, skills, chips, clear, Help, `a`, repositories), `docs/STRUCTURE.md` (answer-focus rule, reply-box key order, key hints, `/api/new`), `docs/DEVELOPMENT.md` (test held keys with real key presses; `getByLabel()` substring matching).
- **Verification:** `npm test` 1958 pass; `npm run test:web` all pass, no skip warning.

## Reflection Candidates

- `docs/STRUCTURE.md` answer-focus rule (global keys stay outside the answer card; held keys never send; the web commits a choice at once where the dashboard stages it). **Resolved:** added to the web app entry with the reply box's key precedence; key hints added to **Web page look**; `/api/new` names `distinctDirectories()`.
- Synthetic key events hid a real bug in review: a check built from `dispatchEvent(... repeat: true)` passed without the fix, because synthetic events never trigger native activation. **Resolved:** `docs/DEVELOPMENT.md` Phone inbox checks now says to hold a real key, and that `getByLabel()` matches part of a name (the "Clear reply" collision in execute).
- Typed and programmatic reply-box updates run similar but separate update sequences in `composer()`. **No action:** a refactor note, low impact.

## Execution notes

- Plan said "update the earlier check that asserted Enter sends typed text while the list shows": no such check existed, so none changed.
- The clear control is named "Clear text", not "Clear reply": Playwright's `getByLabel("Reply")` matches substrings, and every reply check uses it.
- The step chips already showed at every width (they show while the box is empty and focused); only the keys and the key line were new.
- The list stepper's Send shows an `Enter` keycap on fine pointers, as in the approved mockup.
- Help on touch has no `kbd`; it names the controls (⌕, ＋, readout, `↳N`, Mark read, chips, ×).

## Discovered Work

Follow-ups from review, for the parent to log (not fixed in this ticket):
- Help opened from the bell sheet does not move focus into the Help sheet: the focused Help button is replaced and focus falls to the dialog. Impact: a keyboard or screen-reader user lands on nothing. Evidence: `code-critic` pass 1, `web/app.js` `renderSettings()` and `openHelp()`.
- In the chat's answer form, Space or a click on an option selects it without moving focus to the next question or to Send; only a digit advances. Impact: the Enter-sends-from-Send path needs a digit or Tab. Evidence: `code-critic` pass 1, `web/app.js` `questionForm()` (`chosen` runs only from `answerKeys`).
