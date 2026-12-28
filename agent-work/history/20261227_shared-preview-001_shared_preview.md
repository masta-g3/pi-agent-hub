**Feature:** shared-preview-001 → Shared preview
**Worktree:** none (user-approved work on `main`)

## What was built

On the web, a main agent's preview and a working subagent's page share one format and one set of parts:

```
You       5m ago                      (a subagent: the name of the agent that started it)
          can you fix the queue too?
Agent     1m ago · ▸ 3 earlier messages
          Found it. The list was cut at two.
Now       Running npm test 14s
Execute   ✓ Server  ◉ Page 1/4  · Docs
Tasks     ▰▰▰▱▱▱▱▱ 4/9 in all
          ◉ Show both messages
          · Test at phone width
          Show 2 more
----------------------------------------
▸ Commands  ▸ Details
```

A main agent also shows Goal first. A subagent keeps its Conversation fold.

**Removed:** the All tasks fold, the subagent page's own task and message code, and the second copy of steps and list in Details.

## Decisions

- **Counts.** The meter shows the listed tasks (`lens.list.progress`), which in Execute are the current phase. A phase's equal count shows once, on the meter. `in all` shows only when the meter equals the sum of every phase's count (`nodeCount`). A gate counts something else, so both numbers stay. The plan total (`lens.progress`) shows only without a list count or once the list is done.
- **Rest.** Unfinished tasks keep the count and the open item with Show N more; the step moves to Details. A finished list takes no space and moves to Details.
- **Subagent's first row.** `helper.startedBy` and `helper.startedAt` come from the registry row. The name means "started by"; it is absent (the row says Task) once a removal moved the subagent up a level. Later messages to a subagent stay in Conversation, as Hub cannot tell who wrote them.
- **Orchestrator.** Its ticket list is unchanged: one line per ticket.
- **Terminal.** No change: its card already has this order. `EXTENSION_PROTOCOL` unchanged.

## Validation

- `npm test` 2838, `npm run package:check`, `npm run test:web` 715: all pass.
- 20 real pages at 390 and 1440 through a GET-only proxy to the running app: no page errors, bad values or sideways scroll. The new server fields were filled in by the proxy, so the new server was not run end to end on real data. Not tried on a real phone.
