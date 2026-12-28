**Feature:** row-text-001 → Useful row text
**Worktree:** none (user-approved work on `main`)

## What was built

List rows and orchestrator previews say something useful, on the web and in the terminal.

```
before  ── WORKING 8 ─────────                                 after  ── WORKING 8 ↳14 ─────
before  Last Shell command                                     after  Task Ship the checkout
before  Waiting for checkin · /Users/me/x/check.sh 5400        after  Waiting for checkin
before  Doing npm test                                         after  Doing npm test · 38m
before  survey  Read /tmp/10wh/BRIEF.md and follow it…         after  survey  read src/cart.ts
before  Shop ⊛1/4 / WAITING  for 2 subagents · 1 of 4 done     after  Shop / ORCH  Waiting for 2 subagents · 1 of 4 done
```

1. A command that does not read at a glance, or only names a path, gives way to the goal or task, if there is one.
2. A wait for one subagent leaves such a command out.
3. A call of 10 minutes or more shows its age, uncut and neutral, also on subagent rows, and never beside the same shown age.
4. A subagent row says what it does now when that reads at a glance, else its task.
5. An orchestrator's row has exactly one sign: `ORCH` with the count on its line, also while it waits, or `⊛` by the title.
6. The web preview puts an orchestrator's tickets after Goal, You, Agent and Outcome, before Queued.
7. The Working heading counts the running subagents under it; the terminal's orchestrator rows now show `↳N`, so rows and heading add up.
8. An orchestrator's long latest message is cut at rest too, so its tickets stay near the top.

## Decisions

- **Shared rules** live in the core: `readsAtAGlance()`, `helperLead()`, `longCall()`, `leadNamesRun()` (replaces `leadTakesCount()`) and `runTally()`. Each surface keeps its own formatting.
- **The sign follows the drawn line.** When a short window drops the line, the title gets its badge back. A compaction keeps the count, since its row reads ORCH.
- **One simple test for commands**, no shell parser: quoted text is one word, and options count as words.
- **Narrow rows** write the count as `2/7` before they lose a long call's age. A crowded web heading drops its subagent count first.
- **Reading place:** `previewPlace()` follows a ticket row that is drawn again; without that the page jumped 58 px.
- **Text filter:** the list data carries a subagent's launch task where its row shows other words. It is never drawn.
- **Unchanged:** request words, lines per row, order, placement, notifications, `EXTENSION_PROTOCOL`.

## Validation

- `npm test` 2,870, `npm run package:check` and `npm run test:web` 733: all pass.
- Update cost on an isolated server, 27 sessions and 14 running subagents with about 212 call changes a minute: 1 list update a minute before and 56 after with waiting parents, 37.5 and 58 with three working ones. The one-second refresh loop is the limit. Each is about 12 KB, about 0.05 to 0.07 KB on the wire.
- Not tried on the user's live sessions or a real phone.
- Known limit: at 320 px and 150% text with 12 requests and 12 unread, the Working heading still breaks its words after the count is gone.
