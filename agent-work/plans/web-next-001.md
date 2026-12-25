# Clear actions

**Feature:** web-next-001 → Clear actions
**Session:** 01a29f9d-23a9-752c-9e10-eb25288429fc (parent orchestrator)
**Worktree:** the ticket's own Rules worktree, branch `web-next-001`
**Start branch:** web-next-integration
**PR target:** web-next-integration

## Behaviour

1. **Buttons look like buttons (A).** Secondary actions get one quiet outline: Use as reply, Mark read, Later…, Compact, Archive…, Rename…, All actions, Close, the chips in the reply box. One filled button per screen stays. Links inside text, tabs, the header's Search and folds stay as they are. Mock: proposal A in `agent-work/decks/web-polish-gaps.html`.
2. **Conversation is prominent.** On the overview (preview), **Conversation** is a clear button near the top, visible without scrolling at 390×844 and 1440×900 in every state. It is the filled button only when nothing else needs the reader: no answer form, no handoff action. Otherwise it is an outlined button in the same place. It does not move when a request arrives or leaves.
3. **Double-click opens the conversation.** With a mouse or trackpad, a double-click on a session in the list opens its conversation. One click previews at once, as today, with no delay. `Enter` on a list row that is already previewed opens the conversation too. Touch is unchanged: a double tap must not zoom or open by accident.
4. **Command+Enter sends.** `⌘Enter` (`Ctrl+Enter` off Apple devices) sends what the reader prepared, from anywhere in a preview or conversation: from the typed answer, a note or a chosen option it sends the answer form when it is complete, else it goes to the first open question; from the reply box, or with nothing focused and text in the reply box, it sends the reply. With nothing to send it does nothing. It never sends twice, never sends an answer and a reply together, and never fires from the palette, a dialog or another field. The key is shown where Send shows its keys on desktop, and in Help.
5. **Named keys (F).** Desktop shows `Next request · 4 ›` when it fits, else `Next · 4 ›`. A configured shortcut shows what it sends when its label does not say it, for example `/commit`. **Rename…** joins the summary's keys; at 390 the keys may wrap to a second row but never scroll sideways.
6. **Answer focus (web-022).** A click or Space on an option moves focus as a digit key does.

## Corrections from the plan review

These win over the rest of the plan. Each one needs a test.

- **One handler for Command+Enter.** One branch in the document `keydown`, before the `[data-answer]` guard. It returns on `defaultPrevented` or `repeat` and calls `preventDefault()` when it acts, so a focused button does not click as well. The answer form exposes its own `send` and `go` on its root.
- **Only what is visible is sent.** Command+Enter uses a visible reply box, never `draftOf()`: while an earlier prompt is edited, or a phone form is docked, a kept reply draft is hidden. It acts only when focus is on the page body or inside `#app`, not on a list row (there the browser opens a new tab).
- **Enter on a row:** handle it on the row's `keydown`, ignore `repeat`, and require that the row is the one previewed.
- **Double-click applies when the list is beside the page** (`split()`). Below that the first click replaces the list. The first click rebuilds the row's link, so listen on the list container. Test it in WebKit too.
- **One filled button:** Resume on a stopped session counts as something that needs the reader. Add Conversation to the CSS rule that un-fills Send.
- **Answer focus** needs only `input.focus()` on a click: a digit key does no more.
- **Owns:** `.btn` styles, `closeButton()`, `cardActions()`, the composer's keys, the document `keydown`, the layout of `syncPreview()`, `helpSheet()`.

## Decisions

- One CSS rule for secondary actions, on the existing `.btn` family. Remove the text-only variants it replaces. No second outline style.
- Outline tone: `--edge`, or a softer existing token if two outlined keys beside a filled one look busy. Contrast of the outline follows the existing check for control edges.
- Double-click uses the browser's `dblclick`: the first click previews, the second opens. The queue flag follows the rule of 012: a pick clears it.
- `⌘Enter` reuses `sendAnswers()` and the composer's `send()`. No third way to send.

## Context files

**Core:** `web/app.js` (`syncPreview`, `requestBlock`, `cardActions`, `nextRequestPart`, `openFromList`, `questionForm`, `answerKeys`, the composer, the shortcut chips, the global `keydown`, Help), `web/app.css` (`.btn`, `.link-btn`), `scripts/web-check.mjs`, `docs/WEB.md`, `docs/STRUCTURE.md`.
**Reference:** `agent-work/history/20261223_web-polish-012_stay_after_answering.md`; the terminal opens a session with double-click and Enter.

## Implementation Phases

### Phase 1: Keys
- [ ] Add failing checks for Command+Enter from each place, and for double-click and Enter in the list.
- [ ] Build both, with no delay on a single click and no double send.
- [ ] Move focus after a click or Space on an answer option.

### Phase 2: Buttons
- [ ] Give secondary actions one outline and remove the variants it replaces.
- [ ] Place Conversation where every preview shows it without scrolling.
- [ ] Name Next request and shortcut keys, and add Rename to the summary.

### Phase 3: Finish
- [ ] Check 360, 390, 820 and 1440, enlarged text, a light and a dark theme, and touch size.
- [ ] Update Help, `docs/WEB.md` and `docs/STRUCTURE.md`.
- [ ] Run `npm test`, then the full web checks.

## Acceptance Criteria

- [ ] Every action in a preview, conversation and summary has a visible button shape; one is filled at most.
- [ ] Conversation is visible without scrolling in every preview state at 390×844 and 1440×900.
- [ ] A double-click in the desktop list opens the conversation; a single click still previews at once.
- [ ] Command+Enter sends the complete answer or the reply once, from any place in a preview or conversation, and nothing otherwise.
- [ ] Next request, shortcut keys and Rename are named as described.
- [ ] `npm test` and the browser checks pass.

## Discovered Work

## Reflection Candidates
- The flat-look rule and the three-key rule of the summary in `docs/STRUCTURE.md`.
