# Stay after answering

**Feature:** web-polish-012 → Stay after answering
**Session:** 01a29f9d-23a9-752c-9e10-eb25288429fc (parent orchestrator)
**Worktree:** the ticket's own Rules worktree, branch `web-polish-012`
**Start branch:** web-polish-integration
**PR target:** web-polish-integration

Groups A and C of the flow study, approved by the maintainer on 2026-12-23. Evidence: `agent-work/tickets/web-polish-002/findings.md` ("Intent vs queue", "Accepted form returns") and groups A and C in `agent-work/decks/web-polish-flows.html`.

## Behaviour

Today every accepted answer, reply or Mark read on a session with a request opens the next request. The page never asks how the reader got there. Eight testers lost sight of their answer in one-off tasks. All three who cleared five in a row rated the movement 5/5.

| How the reader reached the session | After an accepted answer, reply or Mark read |
|---|---|
| Next request (any button, `]`, the palette entry) | the next request opens, as today |
| An advance from a request reached that way | the next request opens |
| The Inbox's automatic right pane, nothing picked | the pane shows the next request, as today |
| Conversation, opened from a preview in the queue | the next request opens |
| A row, `j`/`k`, Answer on a row, a palette session, a Board card, a notification, a link, Open parent | stay, and show what was accepted |

Staying shows the receipt in place, for example `Accepted · Bubbles · 12:04`, and Next request stays one tap or `]` away with its count. Reload and Back keep the way the session was reached.

Group C is a real bug: for one frame the form is drawn again with "0 answered" after three answers were accepted. The page clears the saved answers while the open conversation still holds the old pending question.

## Decisions

- Queue intent is one flag on the history entry (`history.state.queue`), written by the code that navigates. It is not inferred from the attention state, not stored on the server and not kept in page memory. Reload and Back then need no extra code.
- `openPreview` and `openSession` set or clear the flag on every call. Both reuse `history.state` today, so an entry must never inherit the flag by accident.
- The Conversation button keeps the flag of the preview it sits in.
- Staying is not a new screen: it is what the page already does when no other request is left.
- Answer receipts name the choice: the option's label for one question, `3 answers` for more. A typed answer says `Your answer`. Long labels are cut with an ellipsis by the existing receipt style.
- An accepted question is retired by its exact identity (session, conversation, bridge instance, tool call). Never by session alone: a new question in the same session must appear.
- Retire it in `write()`'s `onAccepted` callback, because `write()` renders the acceptance before `sendAnswers()` resumes. Filter retired calls before the active form is chosen. Keep the retirement until fresh detail of the same bridge no longer lists the call; `dropSpent()` clears too early for this.
- A form shows only when the detail's conversation and bridge match the session on screen. The send and the retirement use that confirmed identity. Today `questionForm()` ignores a mismatch, so an old question could be sent under a new bridge.
- The note field and its key are disabled while an answer is being sent, as the choices are. Today a note typed during a slow send is lost.
- Picking the session that is already open still clears the flag, although the page does not navigate. A change of intent also cancels an advance that is still waiting. Open parent uses `history.back()`: it clears the flag, browser Back does not.
- Advancing still never records an open.

## Shared functions

Three tickets run at the same time and all touch `syncPreview()` and `cardBody()` in `web/app.js`. 012 owns the interaction and navigation bindings. 013 owns the readout and the helper labels. 014 owns the prompt, the activity fields and the log folds. Stay inside your part.

## Context files

**Core:** `web/app.js` (`write`, `advanceFrom`, `advanceAfter`, `nextRequestPart`, `openNextRequest`, `openPreview`, `openSession`, `answerSession`, `sendAnswers`, `formFor`, `showsForm`, `requestBlock`, `syncPreview`, `renderDetail`, both reply paths), `scripts/web-check.mjs`, `docs/WEB.md`.
**Reference:** `docs/STRUCTURE.md` web entry, `docs/DEVELOPMENT.md`, the simulator in `agent-work/tickets/web-polish-002/`.

## Reuse

- `history.state` markers `fromList`, `fromBoard`, `fromParent` in `web/app.js`: the same pattern carries the flag.
- `receiptOf(answer, what)` already prints a named change.
- `state.spent`, `spentRequest()` and `dropSpent`: the existing request-level retirement. Extend this owner; do not add a second reconciler.
- Existing checks "act and advance …", "preview phone Back and Conversation …" and "an answered question does not come back" in `scripts/web-check.mjs`.

## Implementation Phases

### Phase 1: Receipt
- [ ] Add a failing check that records every frame after Send answers.
  Slow the conversation read so the old pending question is still in the detail. Assert that no frame shows the retired form or `0 answered`.
- [ ] Retire the exact answered tool call before the draft is dropped.
- [ ] Cover refusal, unknown delivery, a second pending question and a new question in the session.
  A refused or unknown send keeps the choices. A late read of the old detail never brings the old form back.
- [ ] Block a form whose bridge no longer matches, and notes during a send.
- [ ] Name the accepted answer in its receipt.

### Phase 2: Intent
- [ ] Add failing checks for each row of the behaviour table, on phone and desktop.
- [ ] Write the queue flag on every navigation and read it in `advanceFrom()`.
- [ ] Keep five requests in a row at the same number of actions as today.
- [ ] Check picking the open session again, Open parent, and a pick during a slow send.
- [ ] Check reload, Back, Conversation, an image reply, Later, the last request and leaving early.
- [ ] Check that a stay keeps focus and the reply box usable and shows Next request.

### Phase 3: Finish
- [ ] Update the existing checks and `docs/WEB.md` where they state the old rule.
- [ ] Replay goals 2 to 6 and 12 in the simulator and note the result here.
- [ ] Run `npm test`, then the web checks.

## Acceptance Criteria

- [ ] After an accepted answer, reply or Mark read in a session the reader picked, that session stays open and shows what was accepted, at 390, 820 and 1440. (Phase 2 checks)
- [ ] From Next request and the Inbox's automatic pane, the next request appears with no extra step, five times in a row. (Phase 2 checks)
- [ ] The receipt and Undo belong to the session that was written to, whether the page stays or advances. (existing and Phase 2 checks)
- [ ] No frame after acceptance shows the answered form again; a refused or unknown send keeps the choices; a new question in the same session appears. (Phase 1 checks)
- [ ] Nothing the reader types during a send is lost, and an old question is never sent to a replaced bridge. (Phase 1 checks)
- [ ] The existing browser checks pass.

## Out of scope

- Back stepping through every session the reader selected (one report; see "Back" in the findings).
- Changes to the terminal dashboard. It has no automatic advance after an answer.

## Discovered Work

## Reflection Candidates

- `docs/WEB.md` "Act and advance"; the web entry of `docs/STRUCTURE.md`.
