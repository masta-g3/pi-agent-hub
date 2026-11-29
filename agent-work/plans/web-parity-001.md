**Feature:** web-parity-001 → Answer reply keys
**Session:** 01a22186-9ba2-755e-a20a-323670012b7e (orchestrator)
**Worktree:** set by the orchestrator at launch (branch `web-parity-001`)
**Start branch:** `web-parity-integration`
**PR target:** `web-parity-integration` (the epic's draft PR targets `main`)

# Answer reply keys

Give the web app the dashboard's keys for answering and replying, and fix the small frictions that need no layout change. Parity map rows A1 to A6, A12, A16, A17.

Epic doc: `agent-work/plans/web-parity-000.md`. Mockups (approved): `agent-work/decks/web-parity-mockups.html`. Design spec: `agent-work/tickets/web-parity/design-spec.md`. Parity map: `agent-work/tickets/web-parity/parity-map.md`. Web design rules: `docs/STRUCTURE.md` "Web page look". Check rules: `docs/DEVELOPMENT.md` "Phone inbox checks" (real `press()` for dock buttons; bridge fields through `requestSessionInteraction`).

## Context files

**Core:** `web/app.js` (`questionForm`, the list stepper near `answersFor`, `composer`, `keysSheet`, the global keydown handler), `web/app.css`, `src/web/run-web.ts` (`newSessionOptions`), `scripts/web-check.mjs`, `docs/FEATURES.md`.

**Reference:** `src/tui/question-dialog.ts` (answer keys: lines about 48 to 130), `src/tui/sessions-view.ts` `handleReplyInput` (about 1700: completion, chips, `Ctrl+U`, delivery), `src/core/skill-reply.ts` (`skillMatches`, `toSkillCommand`, `nextSkill`), `docs/FEATURES.md` "Answer from a card" and "Skills in Reply".

## Reuse

- The existing stepper and chat form state (`answersFor`, per-request form memory); the existing note field of the chat form (8,192 UTF-16 units).
- `skillMatches` logic already mirrored in the page for the completion list; the existing step chips rule (`workflowSkillSteps` on the server).
- The existing keys sheet dialog and bell sheet.

## Behaviour

### Answers (list stepper and chat form)
Browser focus order stays native: no key handler takes over Tab. The dashboard's answer keys apply only while focus is inside an answer card, and only on fine pointers for the letter and digit keys.
- **Enter sends, by focus.** Choosing the last unanswered question's option moves focus to the Send key, so Enter sends. In the typed-answer field Enter commits that answer and moves to the next unanswered question, or sends when every question has an answer (the field is one line, so this holds on touch keyboards too). Enter is never handled on the card as a whole: in a note field Enter saves the note and returns to the question, and on any other control Enter is the browser's own activation. Guards as in the reply box: not during IME composition, not on key repeat.
- **Keys while focus is inside the card** (fine pointer; never while a text field has focus): `1`–`9` act as a click on that option (single choice selects and advances as a tap does; multi-select toggles); `←`/`→` previous or next question; `t` focuses the typed answer; `n` opens the note; `Esc` leaves the field, then the card. `Space` and Enter on a focused option are the browser's own activation. Global keys (`j`, `k`, `p`…) do nothing while focus is inside the card.
- **Differences from the dashboard, on purpose:** the dashboard stages a choice and Enter commits it; on the web a choice commits at once, as a tap always has. The dashboard opens answer focus with `Tab`; on the web the card's first option is simply the next Tab stop. Record both in the docs.
- **Visible focus:** the chosen option and the focused option are both visible; after a choice advances, focus is on the next question's first option, or on Send.
- **Hints:** on fine pointers each option shows its number as a keycap while the pointer or focus is in the card; `t` and `n` show on their controls. The keycap's space is reserved so nothing moves. Never on touch.
- **Notes on the list card:** the stepper gets the same per-question note control as the chat form, with the same limit; a note never counts as an answer.

### Skills and step chips (reply box)
- **Completion:** on fine pointers, while the `/` list shows, `↑`/`↓` move the highlight, `Tab` or `Enter` completes to `/name ` and closes the list; the next Enter sends. `Esc` closes the list and keeps the text. A tap completes, as today. This replaces "Enter sends exactly what is typed" only while the list shows. On touch keyboards an unmodified Enter in the reply box still adds a line; completion there is by tap. The handling stays in the reply box's own key handler.
- **Step chips:** with the box empty and focused, the chips show at every width with one highlighted (the step the server marks as next, else the active one). On fine pointers `←`/`→` move the highlight and Enter sends the highlighted step as its skill; a tap fills the box, as today. A hint under the box on fine pointers names the Enter action, as the dashboard's key line does.
- **Clear:** `Ctrl+U` clears the reply box (the dashboard's key); a clear control shows inside the box on touch when it has text.
- **Busy hint:** while the agent works the placeholder reads "Steer now, or Queue for later"; the Steer and Queue titles stay.

### Keys and help
- New global keys: `a` marks the open session's request read (same guard as the Mark read chip).
- The keys sheet becomes **Help**: grouped like the dashboard's (Find, Session, Answer, Reply), keys right-aligned, listing every key above. On touch it lists the tappable controls instead (readout opens the summary, title row, chips). Entry points: `?`, and a **Help** item at the bottom of the bell sheet so touch users can reach it.

### New session
- The repository list names each real directory once: resolve symlinked paths (for example `/tmp` and `/private/tmp`) and keep the first spelling. Web side only; do not change the dashboard's form context.

## Implementation Phases

### Phase 1: Answer keys
- [ ] Browser checks first (desktop context, 1180): Enter in the typed field on the last question sends; choosing the last answer puts focus on Send and Enter then sends; with one question unanswered nothing sends; Enter in a note field saves the note and sends nothing; Tab and Shift+Tab move through the card's controls in document order; `2` chooses option 2 and advances; a digit toggles in a multi-select; `←`/`→` change question; `t`, `n`, Esc; a global key (`j`) does nothing while focus is in the card and a digit typed in a text field is text; IME Enter and held Enter do not send. Touch context: no keycap hints; Enter in the typed field sends; Enter in the reply box still adds a line.
- [ ] Implement in one key handler shared by the list stepper and the chat form.
- [ ] Note control on the list stepper; check that a note alone does not enable Send and that it is sent with the answer.
- [ ] Verify: `npm run test:web`.

### Phase 2: Skills, chips, clear
- [ ] Checks first: `/` then `↓` then Enter completes and does not send; a second Enter sends `/skill:<name>`; Tab completes and keeps focus in the box; Esc closes the list; empty focused box shows chips at 390 and 1440; `→` then Enter sends the highlighted step; tap still fills; `Ctrl+U` clears; busy placeholder.
- [ ] Implement; update the earlier check that asserted Enter sends typed text while the list shows.
- [ ] Verify: `npm run test:web`.

### Phase 3: Help, mark read, repositories
- [ ] Checks first: `a` sends the read for the shown request and does nothing without one; Help lists the groups and every new key on desktop, controls on touch; the bell sheet has Help.
- [ ] Unit test (`test/web-inbox.test.ts` or a run-web test seam): two spellings of one directory give one repository entry.
- [ ] Implement.
- [ ] Docs: `docs/FEATURES.md` Web app keys and answering; note the Enter-completion change.
- [ ] Verify: `npm test`, then `npm run test:web` (never together), no skip warning.

## Acceptance Criteria

- [ ] Enter sends answers once every question has one, from the list card and the chat form, and never before. (Phase 1 checks.)
- [ ] With a keyboard, a question can be answered without the mouse, using the dashboard's number, arrow, `t` and `n` keys, with native Tab order and visible focus. (Phase 1 checks.)
- [ ] A note can be added to an answer on the list card. (Phase 1 check.)
- [ ] `/`, arrow keys and Enter or Tab complete a skill; a literal `/` is never sent by completing. (Phase 2 checks.)
- [ ] Enter on an empty focused reply box sends the highlighted workflow step. (Phase 2 check.)
- [ ] Help lists every key, and a touch user can open it. (Phase 3 checks.)
- [ ] The new-session form lists one repository once. (Phase 3 test.)
- [ ] No file under `src/tui/` changes. `npm test` and `npm run test:web` pass with no skip warning.

## Reflection Candidates

- `docs/STRUCTURE.md`: answer focus rule (global keys stay outside answer focus), as the dashboard states it.

## Discovered Work
