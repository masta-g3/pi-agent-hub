# Stay after answering (web-polish-012)

Flow-study groups A and C, approved by the maintainer on 2026-12-23. Branch `web-polish-012`, merged into `web-polish-integration`. Evidence: `agent-work/tickets/web-polish-002/findings.md` ("Intent vs queue", "Accepted form returns"), groups A and C in `agent-work/decks/web-polish-flows.html`.

## Shipped

- **Stay or advance.** After an accepted answer, reply or Mark read, the page advances only when the reader came through the queue. The queue is:
  - Next request, `]` or its palette entry;
  - an earlier advance;
  - Conversation opened from such a preview;
  - the split pane with nothing chosen.

  Any other pick stays and shows the receipt in place, with Next request one tap or `]` away. The other picks are a row, `j`/`k`, Answer on a row, a palette session, a board card, a notification, a link or Open parent.
- **Queue flag.** The flag is `history.state.queue`. `openPreview()` and `openSession()` set or clear it on every call (`withQueue`). Picking the session already open clears it without navigating (`keepIntent`), which cancels a waiting advance. Open parent clears it on the parent's own entry only. Reload, Back and Forward keep it.
- **Named receipts.** An answer's receipt names it: the option's label (`Accepted · Bubbles · 12:04`), `3 answers`, or `Your answer` for a typed one.
- **"0 answered" bug fixed.** An accepted answer retires its exact tool call (session, conversation, bridge) in `state.retired`, before anything renders. The retirement settles at the number of the first read, started after the answer, that no longer lists the call. `answerable()` drops the call from every older read, and from every read of another conversation or bridge. The retirement ends when the row's conversation or bridge changes.
- **Other questionnaires stay.** The session's other questionnaires show at once: `answeredHere()` lets `showsForm()` ignore the spent request after an answer. Mark read still hides the form.
- **Forms only for the right bridge.** The session screen, the preview and the card offer a form only from a read of the conversation and bridge on screen. While a fresh read is pending, the page does not show "Direct answering unavailable" (`settling`).
- **Nothing typed is lost.** The note field and its key are disabled during a send, like the choices. A refused or unknown send keeps the choices.
- **Focus after a stay.** After an accepted answer on a picked session, focus rests on the session body (`focusBody()`, tabIndex -1). `]`, `j`/`k` and `p` then work at once, and a repeated Enter does nothing. Focus moved during the send is kept, and so is focus after an answer that lands once the reader has left.
- **Docs.** `docs/WEB.md` ("Stay or advance", answered questionnaires) and the `docs/STRUCTURE.md` web entry.

## Decisions

- **Palette Answer.** Answer in the palette acts on the session shown, so it keeps the current intent. Answer on a row is a pick.
- **Where the filter lives.** The filter is `answerable()`, which every detail consumer calls. The plan had named `formFor`/`showsForm` for it.
- **Focus is not the reply box.** The execute gate changed focus from the reply box to the body, because a text field takes `]` as text.
- **Accepted gap, no action.** `answeredHere()` matches any retired call on the bridge, not only the request's own. The window it opens is shorter than the snapshot's own delay.
- **Out of scope.** Back does not step through every selected session, and the terminal dashboard has no advance.

## Verification

- `npm test`: 2,319 pass, 0 fail.
- Full web checks on the tree merged with 013 and 014: 363 of 363.
- New checks cover:
  - every frame after Send answers (fails on the old code);
  - refusal and unknown delivery;
  - two questionnaires, and a new question in the same session;
  - a replaced bridge, and notes during a send;
  - every row of the stay-or-advance table at 390, 820 and 1440;
  - five requests in a row;
  - reload, Back, Conversation, Open parent and a pick during a send;
  - an image reply, Later, and `]` right after a stayed answer.
  - Fixture hook: `world.onAnswer`.
- Simulator replay of goals 2–6 and 12 at 390, 820 and 1440, in latte and mocha. Picked sessions stayed with a named receipt. The queue advanced with the receipt bound to the previous session. Three answers showed no reset frame.
- Critics: code-critic three times; all findings fixed except the accepted gap above. docs-critic once; all three fixes applied.
