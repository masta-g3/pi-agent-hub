**Feature:** terminal-catchup-001 → Terminal catch-up
**Completed:** 2026-12-27 on `main`

## Outcome

1. **Typed text stays.** Answers, notes and replies stay on the card as `KEPT` when their question closes or Pi reloads, stops or starts another conversation. **Put kept text in reply** and **Clear kept text** in `:` act on them. Hub never sends kept text by itself.
2. **New session card.** A session in which nothing was said shows its folder, branch and model.
3. **Words, not codes.** `READY`, `ASKS`, `BLOCKED`, `ERROR`.
4. **The card reads as a conversation.** The request, then `YOU` and `AGENT`, then the work, at every width and with Details open.
5. **Live text in Conversation.** `c` shows the message while the agent writes it.

## Decisions

- **Kept text is derived, not moved.** Drafts are lists matched by exact target and question; a draft whose target or question is gone is drawn as `KEPT`. One without typed text is dropped after a fresh state no longer lists its question. View memory only: quitting `pi-hub` loses it.
- **Keys after a panel closes by itself** are consumed until a frame without it was drawn (`dropCardPanel()`).
- **New session rule** is shared with the web in `src/core/new-session.ts`, which holds no Git. The branch is read once after a fresh bridge state, one read at a time, never while drawing.
- **Fitting.** `fitCard()` owns the card's rows. While the agent works its message folds after four lines (one in the strip) so `NOW` stays in view; at rest it takes up to 14. Blank rows give way before the message. Three columns only with a request or fault.
- **Labels.** A subagent's type and model read `WHO`, because `AGENT` is now its message. An orchestrator's blocked tickets read `STUCK`; not `PARKED`, because the list also holds active tickets with a blocker.
- **Live text** is held outside the pages and drawn only under the newest one. Its record takes its place, so a reader who scrolled up never moves. A short text that ends long is read from its start, unless End was chosen.
- **Unchanged:** web output, `EXTENSION_PROTOCOL` (3), dependencies, and Details on by default.

## Not included

- Keeping typed text across a dashboard restart.
- Writing to subagents from the dashboard, changing the model or effort, prompt search, a copy action.
- Editing a message recalled with `↑` still replaces the unsent draft behind it.

## Validation

- `npm test` (2789), `npm run package:check` and `npm run test:web` passed. The new and changed tests failed on the old code.
- An independent code review found five issues; all were reproduced and fixed test first.
- Live test with the built dashboard and one real Pi session on its own tmux socket: new session card, reply, live text, card order, `KEPT`, put in reply and clear. Proven by unit tests only: a Pi reload with typed text, pinned cards, and a key pressed between a panel's close and the next frame.
