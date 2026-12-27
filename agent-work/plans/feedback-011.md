**Feature:** feedback-011 → Subagent page
**Session:** 01a2b170-7660-752b-b0a9-9e0f90ac88fa
**Worktree:** /Users/manager/.local/share/agent-worktrees/feedback-011-bdee89447e33/hub, branch `feedback-011`
**Start branch:** `feedback-integration`
**PR target:** `feedback-integration` (one epic PR into `main`)

## What You'll Get

**Changes**: on the web, a running subagent's page works like a main session's.

**Looks like**

```text
  storefront
  scout-api        Subagent of Queue fix       2/3 < >
  ● Working
  ------------------------------------------------
  Task     Find where the queue is cut
  Agent    1m ago · latest of 3
           It is cut in queue.ts.
  Now      Running npm test 14s
  Queued   also check the phone
  ------------------------------------------------
  [ Steer now, or Queue for later        ] [Stop]
```

**Adds**: Send, Steer and Queue, waiting messages, Stop for the current turn, model and thinking level, and answering its questions.
**Removes**: the rule that a subagent's page is read only.
**Not included**: rename, archive, restart, fork or delete for subagents; pictures; a dashboard page (`Enter` opens it in Pi); subagent failures under Health; any change to pi-tmux-subagents.

## Acceptance Criteria

- [ ] A live subagent's page sends, steers and queues; shows, edits and removes waiting messages; stops the current turn; changes model and thinking level; and answers its questions, on phone and desktop.
- [ ] The page says it is a subagent, links to its parent, and offers no rename, archive, restart, fork, delete or image input. The server refuses each of them for a subagent, whatever the page sends.
- [ ] Every write names the exact subagent and running Pi that the page showed. A replaced or ended one is refused and nothing is delivered.
- [ ] A finished subagent shows its saved answer and has no reply box. Text not yet sent stays on the page, can be copied, and is never sent by itself.
- [ ] After a user stop, the subagent stays open and can be replied to.
- [ ] A subagent whose Pi runs an older Hub extension keeps today's read-only page and says to reload.
- [ ] Main sessions, the dashboard, tiers, counts and notifications do not change.

## Reuse

The bridge with `readOnly` and `READ_ONLY_KINDS` in `src/extension/session-interaction.ts`; `held-messages.ts`; `identify`, `childView()`, `boundTarget()` and `write()` in `src/web/server.ts`; `inboxChild()`; the main session's composer, queue, stop, model panel and question form in `web/app.js`; `syncHelper()` for what only a subagent has.

## What the producer does today (pi-tmux-subagents, read 2026-12-26)

- **User stop:** the turn ends as `aborted`. The subagent stays open, also a one-shot, without an idle limit. A parent that waits for this turn is told it failed. A later reply that finishes writes the answer, which the parent reads at its next look; it gets no second notice.
- **Reply to an idle reusable subagent:** it runs a normal turn and saves a new answer. The parent expected nothing, so it gets no notice.
- **One-shot:** it closes itself as soon as its run ends well. A message Hub holds is delivered before the run ends, so it still counts. Text being typed does not keep it open.

These fit the approved rule (the parent sees the result, not that the user wrote), so the producer stays as it is.

## Approach

- The bridge gets a list of kinds a subagent accepts beside what it reads: send, stop, queued reads and changes, take-back, models, set-model and submit-answer. Forks, pictures, images and dashboard shortcuts stay refused there. The check stays in one place in `handle()`.
- `state` for a subagent sends the same bounded facts as for a parent and says it takes writes. Without that mark the page stays read only. `EXTENSION_PROTOCOL` stays 3.
- The Hub extension still never writes a subagent's heartbeat, and `interactionTarget()` still never returns one: the dashboard and all session routes keep refusing subagents. The web reaches one through its parent route, `/api/sessions/<parent>/agents/<child>/<action>`, with a fixed list of actions, and binds each write to the identity from `identify`.
- Share the handlers behind the session routes instead of copying them. A write to a subagent does not touch, acknowledge or reopen the parent, and does not move the reader.
- The page takes the main session's parts by what the server offers, not by a second set of components. Its header, task, folds and saved answer stay.
- `/compact` and `/reload` typed there work as in a main session, unless a check of the producer shows a reload loses its job; then refuse them with a reason.

## Implementation Phases

### Phase 1: Bridge
- [ ] Test and open the allowed kinds for a subagent, with every other kind still refused
- [ ] Test the extension beside the producer's bootstrap: held messages, stop, model change, and a one-shot that takes a queued message before it closes

### Phase 2: Web server
- [ ] Test and add the subagent write routes over the shared handlers, with refusals for a replaced, ended or older one
- [ ] Give the page the interaction facts it needs

### Phase 3: Page
- [ ] Write failing web checks, then reuse the composer, queue, stop, model panel and question form
- [ ] Keep unsent text when the subagent ends, with Copy
- [ ] Check 390 and 1440, light and dark

### Phase 4: Close
- [ ] Try it live in an isolated Pi with its own tmux socket: steer, stop, reply after stop, one-shot ending while text is unsent
- [ ] Change the read-only rule in `AGENTS.md` and `docs/STRUCTURE.md`; update CHANGELOG, `docs/FEATURES.md` and `docs/WEB.md`
- [ ] Run `npm test`, `npm run package:check` and the web checks, one at a time
