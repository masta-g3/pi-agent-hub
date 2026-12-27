# feedback-011: Subagent page

A running subagent's web page works like a session's: Send, Steer, Queue, waiting messages, Stop, model and thinking level, and its questions. All eight acceptance criteria are met.

## What changed

- **Bridge:** in a subagent, `src/extension/session-interaction.ts` answers `SUBAGENT_KINDS` and refuses forks, pictures, images and shortcuts. Its state carries `takesWrites`; without it (an older extension) the page stays read only and asks for `/reload`. `EXTENSION_PROTOCOL` stays 3.
- **Server:** `/api/sessions/<parent>/agents/<child>/…` takes `CHILD_WRITES`. `childTarget()` compares the page's Pi session and bridge with the live one and looks at the row before and after. `targetWrite()` is shared with the session routes; a subagent write touches and acknowledges no row.
- **Page:** the session's composer, waiting list, Stop, model panel and question form. Every control and late answer uses `viewOf()` and `apiOf()` of the session it was drawn for. The band says "Subagent of" with a link, and holds the previous and next keys.
- **Unsent text:** what was typed for a subagent that ended, was replaced or left the list, or for a question that closed, stays as text with Copy. Nothing sends it. It also keeps the page open after Remove (feedback-009).

## Decisions

- Its parent sees the result, not that the user wrote. The producer (pi-tmux-subagents) did not change.
- `/reload` is refused there: it runs in Pi.
- Text left on the page never says it was not sent, since a lost answer can leave a message that did arrive.
- A message to an idle subagent is confirmed only after 1 s. A one-shot closed 55 to 85 ms after its run settled, reads as idle meanwhile and even starts a run for a late message. With keys held down in its terminal it took up to 1.01 s, so a message sent in the first 10 ms or so could read as accepted. Pi gives extensions no event before `session_shutdown`.

## Left out

- A main session does not show a typed answer once its question closes elsewhere.
- A subagent of a subagent has no page (`nested-subagents-001`).

## Checks

Live with real Pi and pi-tmux-subagents and a scripted model: nothing reached the parent or a sibling. On the tree merged with feedback-009: `npm test` 2741 pass, 1 skip; `npm run package:check` passes; `npm run test:web` 694 pass. Main tests: `test/web-server.test.ts`, `test/session-interaction.test.ts`, `test/extension.test.ts` and the web checks named "subagent".
