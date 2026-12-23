# branching-004 · Fork navigation

[Conversation branching](../plans/branching-000.md) · [Historical fork engine](20261222_branching-001_historical_forks.md) · [Web prompt editing](20261223_branching-002_web_prompt_editing.md) · [Terminal prompt editing](20261223_branching-003_terminal_prompt_editing.md) · [Web guide](../../docs/WEB.md#fork-from-message) · [Dashboard guide](../../docs/FEATURES.md#fork-from-message)

## What shipped

- A session made by editing a message shows **FROM** with the original's title and offers **Go to original**. Its original offers **Go to fork**, or a list with title, status and time, oldest first.
- `historicalForks()` reads the recorded edge from the original's end, beside `historicalForkSource()`. Stopped and archived rows link. Deleted, reserved or replaced ones never do, and Hub never offers a replacement in their place.
- **Terminal:** two keyless palette actions select the row and do nothing else. Board and pin workspaces name the original on their identity line. List rows keep their shape.
- **Web:** FROM is a link on the session card, and a loaded source prompt shows its fork count. Links open the exact conversation, need a link back from the destination, and never move someone who left. The server checks the conversation and its links again after waiting for Pi.
- **Fixed from branching-002:** a tap chooses the prompt that was pressed, even when the dock shrinks before release. Ctrl/⌘+Enter during the prompt check now says “Checking the message · Try again in a moment” and sends nothing.

## Decisions

- Web links open the conversation, not the preview: only that route can refuse a replacement after it opens. It counts as the user's own open.
- Whole-session forks get no links, because they record no source.
- FROM follows WHERE, but comes after the work lines on run cards and on docked cards whose WHERE already moved there. It does not count as a report.
- A chosen fork that goes away leaves nothing chosen, so Enter never takes its neighbor. The newest web link choice wins over one still being read.
- A web link works with focus already in an answer form; focus that moves into one later cancels it.
- The early Ctrl/⌘+Enter message was the parent's decision: no note on every open, no queue and no retry.

## Verification

All six acceptance criteria passed. Typecheck, `git diff --check` and 382 browser checks passed on the final code. 2,376 Node tests passed in private tmux with Pi 1.11.0 (zero skipped), before the last page-only change. Inspected phone and desktop renders in light and dark; no physical phone test.

The [real-Pi proof](../tickets/branching-004/fork-links.mjs) passed all five checks on both surfaces, also before that change: no link without forks, both directions on web and terminal, a list of two forks, and a fork restarted as new losing its link. Run from the built Hub checkout:

```sh
node agent-work/tickets/branching-004/fork-links.mjs <pi-package-root> <rules-checkout> <playwright-package>
```

The browser check “Fork from message (phone)” failed now and then because it pressed Ctrl+Enter during the prompt check (4 of 150 runs). It now waits for Send; 0 of 300 failed.

## Reflection candidates

Updated the [structure](../../docs/STRUCTURE.md#historical-forks), [web](../../docs/WEB.md#fork-from-message) and [features](../../docs/FEATURES.md#fork-from-message) guides. No follow-up remains.
