# Overview context

**Feature:** web-polish-014 → Overview context
**Session:** 01a29f9d-23a9-752c-9e10-eb25288429fc (parent orchestrator)
**Worktree:** the ticket's own Rules worktree, branch `web-polish-014`
**Start branch:** web-polish-integration
**PR target:** web-polish-integration

Groups G and H of the flow study, approved by the maintainer on 2026-12-23. They answer two problems the maintainer reported. Evidence: `agent-work/tickets/web-polish-002/findings.md` ("Last prompt and the earlier observations"), `agent-work/tickets/web-polish-011/findings.md` (design "Recent"), and groups G and H in `agent-work/decks/web-polish-flows.html`. The mock frames there are the visual reference.

## Behaviour

**G. Your last prompt, web only.** The overview (preview) shows the instruction the agent is answering, under the goal:

```text
Guest checkout for mobile shoppers

You  Add guest checkout. Validate the address
     before payment, and keep the cart…

Doing   Wire the payment form to the tokenizer
Now     bash npm run test -- payment
Recent  4s  read test/web.ts
        9s  read test/fork.ts
        12s bash npm run typecheck
```

- Two lines at most, then an ellipsis. Conversation has the full text.
- Hidden when it only repeats a goal, subtitle or headline shown on the same page.
- A request (question, blocker, handoff) stays first; the prompt never pushes it down.

**H. Recent calls, both surfaces.** Three finished calls sit under Now, with their age. Older ones stay folded: `Older calls` on the web, Details in the terminal. Between two calls, the web row and the conversation header say `Last` before the finished call, so it is never shown as live. The open tool list does not change.

## Decisions

- The prompt comes from the bounded live state the overview already reads (`session-interaction` bridge), next to `lastMessage`. No conversation read, no heartbeat field, no registry or browser storage.
- The extension sends a label, not the raw message: the typed words first, else `/review` or `@file`. The rules are those of `splitPrompt`/`promptLabel` in `web/chat.js`. One implementation serves both: move the parser to a shared module that the server also serves to the page, as `src/core/transcript.ts` is today. Then cut to 160 characters.
- `/skill:review focus on tests` is shown as `/review focus on tests` only when the skill block is recognised. When expansion markup is malformed or incomplete, send no label. Never show part of a skill or file body. `splitPrompt()` returns malformed markup as typed text on purpose, for the transcript: keep that there, and add the stricter reading for the label before the cut to 160.
- The prompt is the latest user message on the exact active branch, also before the agent's first reply. Shell output, tool results and extension messages are not prompts.
- A repeat is an exact match after whitespace, letter case and closing punctuation are ignored. A prompt that adds words is not a repeat.
- An older bridge without the field shows no prompt and no message about it.
- `card.log` in `src/web/inbox.ts` is capped at three today, while the heartbeat publishes six. Pass the whole published list and split it in the page: three under Recent, the rest under Older calls. No Older calls key when there are none.
- Leave `rowLead()` as it is: it already picks the current or the last call. `work.tool` tells a live call from a finished one, so the label follows it. The conversation header gets the last call from the server.
- Recent uses the published `activity.recent` list. No faster polling, no new field, no tool output.
- When the session has a request, or is an orchestrator, Now and Recent stay in Details, as Now does today.
- Recent stays after a turn ends, with its ages, as measured in 011.
- In the terminal, `selectedCard()` first reserves everything it shows today, then decides how many Recent rows fit, 0 to 3. Its own Details leaves out exactly those rows, so each call is in one place. Pins and the board keep their full LOG and their current content.

## Shared functions

Three tickets run at the same time and all touch `syncPreview()` and `cardBody()` in `web/app.js`. 012 owns the interaction and navigation bindings. 013 owns the readout and the helper labels. 014 owns the prompt, the activity fields and the log folds. Stay inside your part.

## Context files

**Core:** `src/core/conversation.ts`, `src/core/session-interaction.ts`, `src/extension/session-interaction.ts`, `src/web/server.ts` (preview detail, served modules), `src/web/inbox.ts` (last call), `web/chat.js`, `web/app.js` (`syncPreview`, `cardBody`, `cardLog`, `activityLine`, row line labels), `src/tui/layout.ts` (selected card, `workspaceEvidenceLines`), the three-entry assertion in `test/web-inbox.test.ts`.
**Reference:** `src/core/transcript.ts` and how it is served at `/transcript.js`; `docs/STRUCTURE.md` bridge protocol and card anatomy; `agent-work/tickets/web-polish-011/measure.mjs`.

## Reuse

- `lastAssistantText()` beside which the prompt reader sits; the same branch walk and bounds.
- `promptLabel()` rules and their tests.
- `cardLog()` on the web, `actionRow()` and `fieldLines()` in the terminal.
- The bridge's state budget and `boundedPreview()`.

## Implementation Phases

### Phase 1: Prompt
- [ ] Add failing tests for the label: words, skill, file, both, malformed markup, 273 characters.
- [ ] Move the prompt parser to one shared module used by the page and the extension.
- [ ] Send the bounded label in the live state and expose it on the preview detail.
- [ ] Test a fresh prompt before any reply, a branch change, an old bridge and a wrong session.

### Phase 2: Overview
- [ ] Add failing web checks for the prompt line, its two-line cap and repeats.
- [ ] Show the prompt under the goal and below a request, in the mock's type and space.
- [ ] Check 390, 820 and 1440, enlarged text and one dark theme.

### Phase 3: Recent
- [ ] Add failing tests for Recent on the web overview and the terminal card.
- [ ] Show three finished calls under Now on both, and fold the older ones.
- [ ] Say Last for a finished call in the web row and the conversation header.
- [ ] Check the terminal card's space rules, short windows and the open or closed Details.

### Phase 4: Finish
- [ ] Repeat the five runs of 011 on the shipped preview and compare with its recorded numbers.
  `measure.mjs` patches the old code and renders the summary without preview mode. Change it to run the unpatched page through the preview path. Compare names, requests and heartbeat writes.
- [ ] Update `docs/WEB.md`, the bridge entry in `docs/STRUCTURE.md` and dashboard Help if needed.
- [ ] Replay goals 7 to 9, 11, 12 and 24 in the simulator and note the result here.
- [ ] Run `npm test`, then the web checks.

## Acceptance Criteria

- [ ] The web overview shows the latest instruction in at most two lines, also before the agent's first reply, unless it repeats text shown on that page. (Phase 1 and 2 checks)
- [ ] No skill body, file body, other branch, draft or older prompt appears in it, and it is not written to the heartbeat, the registry or browser storage. (Phase 1 tests)
- [ ] A request stays the first thing on the overview at 390, 820 and 1440. (Phase 2 checks)
- [ ] The overview and the terminal card name the three latest finished calls under Now; a finished call is never drawn as live. (Phase 3 tests)
- [ ] In the five measured runs the web overview names at least 42 of 80 calls, with no more web requests or heartbeat writes than today. (Phase 4)
- [ ] `npm test` and the existing browser checks pass.

## Out of scope

- The prompt on the terminal card (no evidence from terminal users; the card's rows are scarce).
- Sending the agent's thoughts, faster polling, changing which 30 calls the open list names.

## Discovered Work

## Reflection Candidates

- The project's `AGENTS.md` says finished tool calls show as LOG only under Details, and that the heartbeat/bridge carries only the latest message. Both need the new rule.
- Card anatomy and bridge protocol in `docs/STRUCTURE.md`; the overview in `docs/WEB.md`.
