**Feature:** feedback-006 → Overview order
**Session:** 01a2b170-7660-752b-b0a9-9e0f90ac88fa
**Worktree:** /Users/manager/.local/share/agent-worktrees/feedback-006-0f90bc3b5300/hub, branch `feedback-006`
**Start branch:** `feedback-integration`
**PR target:** `feedback-integration` (one epic PR into `main`)

## What You'll Get

**Changes**: the web overview reads top to bottom in the order things happened, each message with its age, and sending a message leaves you where you are.

**Looks like**

```text
Goal    Ship the feedback fixes as one pull request

You     5m ago
        can you fix the queue too?

Agent   1m ago · latest of 4
        Found it. The list was cut at two.
        › 3 earlier

Now     Running npm test · 14s
        Step 2 of 5: Execute

Queued  also check it on the phone
          Sent after the current step      ⋯
        2 more

"3 earlier" opens in place:

Agent   ⌄ 3 earlier · Show fewer
        4m ago  Looking at the queue code.
        3m ago  The preview only gets two lines.
        2m ago  Checking the phone layout.

        1m ago · latest of 4
        Found it. The list was cut at two.
```

**Adds**: the time of your prompt and of the agent's message, and how many messages the agent wrote since, in the live bridge read. Live only; nothing stored, nothing in a heartbeat.
**Removes**: the unlabelled goal and message at the top; the jump to another session after a reply.
**Not included**: a new dashboard card layout, any change to answers, Mark read or the queued list.

## Acceptance Criteria

- [x] While the agent works or rests without a request, the web overview shows, in this order: Goal, then You and Agent oldest first, then Now, then Queued. Each text names what it is; You and Agent show an age.
- [x] Now shows only while the agent works, with the step note under it. Stopped: no Now, and the step note is in Details.
- [x] With several agent messages since the user's last one: `latest of N`, and `N-1 earlier` opens them in place, oldest first, each with its age; `Show fewer` folds them. With one message neither shows. An older bridge shows no age and no count.
- [x] When the user wrote last, the agent's message from before shows above You with its age and no count.
- [x] Long messages stay cut with `Show all`, so Now stays on screen at 390 and 1440 with ordinary text.
- [x] Requests, questions and faults still lead, and their pages keep today's order below.
- [x] Sending a message from the overview or the conversation (Send, Steer, Queue, with or without images) never moves the reader to another session, however they got there. The default right pane keeps the session replied to, also after its request clears, until the reader picks another or presses Next request. Answers and Mark read still move on.
- [x] Dashboard card: same layout; YOU and SAID show the same ages; a message older than the user's last one is labelled EARLIER, not SAID.
- [x] Polling keeps the reading place, focus and what is open; a branch or session change closes it and never shows another conversation's text.

## Reuse

- `syncPreview()`, `saidSection()`/`showSaid()`, `cardField()`, `body.hubMemo`, `.queue-toggle`, `.ago` clock and `previewPlace()` in `web/app.js`.
- `lastAssistantText()`, `lastPrompt()`, `liveText()` and `readConversation()` in `src/core/conversation.ts`; the state read in `src/extension/session-interaction.ts`; `validResult()` in `src/core/session-interaction.ts`.
- The conversation route and the paging that feedback-003 uses (`BRANCH_GONE`; its `readBack()` is for prompts only) and `acceptPage()` in `src/core/transcript.ts`.
- `write(..., { advance })`, `advanceFrom()`, `advancePane()`, `holdPane()` and `paneRequest()`.
- `detailLines()` prompt and SAID blocks in `src/tui/layout.ts`.

## Approach

- **Facts.** The bridge state gets optional facts: the prompt's time, the message's time, the count of agent messages since the last user entry, the branch id and that entry's id as the turn's anchor, and, only when the user wrote last, the agent's previous message with its time. `lastMessage` keeps its meaning: other readers rely on "nothing newer than the prompt". `EXTENSION_PROTOCOL` stays 3.
- **Budget.** Charge the UTF-8 bytes of every added field, and of the fitted message, which is not charged today. Send an age, count or anchor only with the text it describes. Extend the near-cap questionnaire test: the state reply must still fit.
- **One definition of a message.** `lastAssistantText()` and the state read's live text join an entry's blocks; the conversation splits text around tool calls. The latest text, the count and the opened list all use the conversation's own text items after the last user entry, also when that entry has no prompt label. Text being written counts as the latest and is replaced by its recorded item, never counted twice.
- **Opening the earlier ones.** On click, read the newest conversation page, then older pages through the existing pager and `acceptPage()`, by item id, never by text. All of them open in place, a page at a time: when more remain, `Show older` at the top loads the next page. Nothing jumps to the conversation. Keep them in page memory with the preview body; drop them, and any late answer, when session, bridge, branch or anchor differs. A failed read says so on that line and leaves the rest. New messages while open join the list.
- **Layout.** One keyed part per message in `syncPreview()`, ordered by time, so a poll updates in place. Only the ordinary overview uses it: a request, a question, a fault, a failed turn or an interruption keeps its own lead, decided by feedback-001's predicates, never by runtime status alone. Leave its transcript notice and Resume guards as they are.
- **Stay after sending.** Replies call `write()` without `advance`. That alone does not hold the default pane: `paneRequest()` drops its hold once the request clears, which can happen in a snapshot before the receipt. Set an exact session and conversation hold before either reply path sends, and resolve it from the fleet rows without needing a request. A pick, Next request, an answer or Mark read replaces or releases it. Remove code that only the reply's advance used.
- **Dashboard.** Ages through the existing age helper. EARLIER shows the bridge's previous message when there is one, else the read handoff's text. The card and `C` resolve the shown message in one place, so `C` can expand an EARLIER one.

- **Another session changes the run section of the preview** (`Orchestration Ticket Map`, uncommitted in the main checkout, 2026-12-26). It puts the run first in the facts through `syncTickets()`. Keep the run section first and this ticket's order below it, and do not edit the run section; the parent merges their work when it lands.

## Implementation Phases

### Phase 1: Facts
- [x] Test and add the times, count and previous message to the bridge state, its validation and the web route

### Phase 2: Web overview
- [x] Write failing web checks for order, labels, ages, expanding, more than one page, polling, branch change, failed and interrupted turns, and an older bridge
- [x] Draw the overview in time order
- [x] Look at it at 390 and 1440, light and dark, with short, long and many messages

### Phase 3: Stay after sending
- [x] Change the web checks that expect a reply to advance, then stop replies from advancing and hold the default pane, also when the request clears before the receipt

### Phase 4: Dashboard and close
- [x] Test and add the ages and EARLIER on the card
- [x] Update CHANGELOG, `docs/FEATURES.md` and `docs/WEB.md` (Preview, Stay or advance)
- [x] Run `npm test`, `npm run package:check` and the web checks, one at a time

## Progress and choices (2026-12-26)

Work is on `feedback-006`, with `feedback-integration` (ticket map) merged. Every phase is done; the checks, docs and pictures after the merge are not committed yet.

- **Text being written** shows the time the agent began it; once recorded, the time Pi recorded it. It counts once.
- **Subagent bridge** sends no ages, count or earlier message; their cards are unchanged.
- **Outcome.** (Review: when you wrote last, its publish time decides whether it stands above or below You; a handoff that answered you without words reads SAID on the card, not EARLIER.) The last handoff you read was an unnamed headline at rest. It is now a fact named `Outcome` beside the agent's message, left out when it repeats it.
- **Doing** goes with the step: under Now while the agent works, in Details at rest. Tasks and Subagents stay between Now and Queued.
- **A parent waiting for its subagents** keeps Now (`Waiting for ...`) and its step: the work goes on.
- **Prompt hidden** when it repeats the goal or title, as before.
- **Earlier messages** each keep their own four-line cut and `Show all`.
- **Later** on a session held by a reply lets it go, as an answer does.
- **Dashboard ages**: YOU leads with it, SAID has it in its rule; below 100 columns SAID has it at the end of its first line, else on its own line.
- A table or code block in a cut message no longer shrinks to nothing.

- **Lost tap on a phone**: after a reply the first tap on Mark read missed, as the status line came back when the box lost focus. A press on a key above the box now lands where it began and then takes the focus, so the keyboard closes. This also covers `phone-tap-001`, checked in the preview and the conversation.

Screenshots: `SHOTS=<dir> node scripts/web-check.mjs "overview pictures"`, kept in `agent-work/tickets/feedback-006/`.

## Reflection Candidates

- Done: `AGENTS.md` and `docs/STRUCTURE.md` name `EARLIER`, `LastWords` and its bounds, that a reply never moves the reader, and the phone press rule.
- To feedback-009: `finished subagents fold under one line` fails now and then because of its fixture. Each ended row gets its own `Date.now()`, rows sort newest first and the list is capped (`LIST_CHILDREN`), so when the clock ticks while the rows are built, `done-0` is the oldest and falls under `+ N more`. One shared time passed 3 of 3 runs; a time per row, 1 ms apart, failed 3 of 3.
- Not fixed, for the PR: on a phone-width window, a drag over text while the reply box has focus selects nothing: the status line comes back and moves the text. Present before this ticket.
- For commit: close `phone-tap-001` with this ticket.
