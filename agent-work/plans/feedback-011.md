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
- [ ] After a user stop, the subagent stays open and can be replied to. A stop while Pi waits to retry may count as a failure, which stays open until its idle limit.
- [ ] A draft, queued message, stop, answer or model change on a subagent's page never reaches its parent or a sibling, and the reverse, also when the reader moves while a write is on its way.
- [ ] A subagent whose Pi runs an older Hub extension keeps today's read-only page and says to reload.
- [ ] Main sessions, the dashboard, tiers, counts and notifications do not change.

## Reuse

The bridge with `readOnly` and `READ_ONLY_KINDS` in `src/extension/session-interaction.ts`; `held-messages.ts`; `identify`, `childView()`, `boundTarget()` and `write()` in `src/web/server.ts`; `inboxChild()`; the main session's composer, queue, stop, model panel and question form in `web/app.js`; `syncHelper()` for what only a subagent has.

## What the producer does today (pi-tmux-subagents, read 2026-12-26)

- **User stop:** when the last message ends as `aborted`, the subagent stays open, also a one-shot, without an idle limit. A stop while Pi waits to retry can leave `error` instead, and then its idle limit (15 minutes by default) runs. A parent that waits for this turn is told it failed, unless a reply starts before its next look. A later reply that finishes writes the answer, which the parent reads at its next look; it gets no second notice.
- **Reply to an idle reusable subagent:** it runs a normal turn and saves a new answer. The parent expected nothing, so it gets no notice.
- **One-shot:** it closes itself as soon as its run ends well. A message Hub holds is handed to Pi before the run settles, with a time limit. Pi reads as idle while the run settles, so a Send at that moment can look accepted while the subagent closes.
- **`/compact`** changes its usage and starts no turn. **`/reload`** replaces the bridge and does not restore a stopped or failed state.

These fit the approved rule (the parent sees the result, not that the user wrote), so the producer stays as it is.

## Approach

**Bridge**
- Keep two facts apart: that it is a subagent, and which writes it takes. Beside what it reads, it accepts: send-message, stop, take-back, read-queued, change-queued, models, set-model and submit-answer. Forks, pictures, images and dashboard shortcuts stay refused. One check in `handle()`.
- `state` adds only what those need (queued, returned, times and counts of the words) and a mark that it takes writes. Without the mark the page stays read only. Failed-turn notices and the task stay as they are. `EXTENSION_PROTOCOL` stays 3.
- A message is text: only a loaded skill expands, as for a queued message, and `/compact` runs. `/reload` is refused with a reason, and no other command runs.
- Track an open prompt for a subagent in memory, so a prompt Hub cannot answer still says to answer in Pi. Hub still writes no heartbeat for it.
- A message sent at the moment a one-shot closes: if Hub cannot confirm that it was taken, the answer is Delivery unknown and the draft stays.

**Web server**
- `/api/sessions/<parent>/agents/<child>/<action>` with a fixed list of actions, behind the same Host, Origin and body checks as every POST. The session routes, `interactionTarget()` and the dashboard keep refusing subagents.
- Share the functions that take a target, not the routes: a subagent write touches, acknowledges and changes no registry row, neither its own nor its parent's.
- Each write carries the managed id, Pi session and bridge the page showed. The server checks that it is still under that parent and live, compares with `identify`, and never substitutes a newer one.

**Page**
- Three ids differ here: the parent in the address, `parent/child` for the view, and the subagent's own. Every control and late callback keeps the address and target it was drawn for. Drafts are kept by managed id and Pi conversation. The right pane of the Inbox stays for main sessions.
- Take the main session's parts by what the server offers. Header, task, folds, saved answer and `Remove` (feedback-009) stay.
- An answered question uses the same retirement check, from the subagent's own read. Answering one does not move the reader or spend a request of the fleet.
- When the subagent ends or leaves the list, its last draft stays on the page as text with Copy, and nothing can send it.
- A `/compact` there gets no watcher of its own; its state shows as today.

## Implementation Phases

### Phase 1: Bridge
- [ ] Test and open the allowed kinds for a subagent, with every other kind still refused
- [ ] Test the extension beside the producer's bootstrap: held messages, stop, model change, a one-shot that takes a queued message before it closes, and a late send while it closes

### Phase 2: Web server
- [ ] Test and add the subagent write routes over the shared handlers, with refusals for a replaced, ended or older one
- [ ] Give the page the interaction facts it needs

### Phase 3: Page
- [ ] Write failing web checks first, with one that goes parent → subagent → sibling with three drafts and a write on its way; then reuse the composer, queue, stop, model panel and question form
- [ ] Keep unsent text when the subagent ends, with Copy
- [ ] Check 390 and 1440, light and dark

### Phase 4: Close
- [ ] Try it live in an isolated Pi with its own tmux socket: steer, stop, reply after stop, one-shot ending while text is unsent
- [ ] Change the read-only rule in `AGENTS.md` and `docs/STRUCTURE.md`; update CHANGELOG, `docs/FEATURES.md` and `docs/WEB.md`
- [ ] Run `npm test`, `npm run package:check` and the web checks, one at a time
