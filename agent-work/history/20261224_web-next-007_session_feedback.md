# Session feedback

**Feature:** web-next-007 → Session feedback
**Branch:** `web-next-007`, PR target `web-next-integration`

The card shows your last prompt, and Compact, Reload and Stop say what really happened, on the dashboard and the web. Covers web-016, web-018, web-026 and web-nav-001.

## Decisions

- **Prompt:** the terminal card shows `YOU` after GOAL, two lines at most, only on spare rows and never with Reply open. `repeatsText()` is the one repeat rule for both surfaces.
- **Compaction:** the extension publishes `activity.compaction` from Pi's own events. The size after is Pi's estimate and known only for Hub's own Compact. The 60-second watchdog is gone; an end Pi never reports is dropped after two heartbeat ticks with Pi idle, without a claimed result.
- **Context:** after a compaction the reading is the new size, or `after compaction`, never the old number.
- **Messages during a manual compaction** are refused with a reason, because Pi throws after the send returned. During an automatic one they queue.
- **Reload** keeps the reader on the preview or conversation and ends as Reloaded. The web says it is not confirmed after 30 seconds.
- **Stop:** Pi moves queued messages into its own editor and drops their pictures. Every open page offers them, also after a reload; the bridge clears Pi's editor and gives the text to one claim, which can ask again after a lost answer or another Stop. Nothing is sent by itself.
- **Put in reply box** is on the web only; the terminal says the messages are in Pi's editor. A picture counts as dropped only when it was sent through Hub.
- **Back:** polish-015 had fixed the crash. `renderDetail()` now also draws only the detail of the current address.
- A session not reloaded with this version keeps its plain receipts.

**Accepted limit:** text given to a page but not yet received is lost if Pi ends or reloads at that moment; the bridge keeps it in memory only.

## Validation

- After merging 003 and 006: `npm test` 2458 pass; full web checks 476/476.
- Real Pi 1.11 in a disposable Hub: `agent-work/tickets/web-next-007/feedback.mjs` (Compact, a refused Compact, Reload, Stop).
- Screenshots at 390, 820 and 1440 in catppuccin-latte and mocha, taken before the review fixes.
- code-critic, three passes: six issues, all fixed.

## Discovered Work

None.
