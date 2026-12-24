# web-polish-002 Flow study

Twelve GPT Terra testers tried 24 goals at 390, 820 and 1440 pixels. The [simulator](../tickets/web-polish-002/) served the real page over an in-memory fleet and scripted agents. No live Hub, real conversations or product changes. See the [findings](../tickets/web-polish-002/findings.md) and [rerun guide](../../docs/DEVELOPMENT.md#replaying-web-flows-with-gpt-terra-testers).

## Decisions

On 2026-12-23 the maintainer approved all eight groups in the [decision page](../decks/web-polish-flows.html), including F, originally recommended for hold.

- **web-polish-012 (A, C):** Stay in an explicitly chosen session and show accepted answers without briefly resetting the form. Keep automatic advance for Next request and the automatic Inbox pane. Starting a queue by picking a session costs one extra Next request tap.
- **web-polish-013 (B, D, E, F):** Find loaded prompts, keep the reading position on rotation, name Actions and Helpers and explain Board access on narrow screens.
- **web-polish-014 (G, H):** Show the latest instruction when it adds to the goal, and separate recent calls from live work. The [companion study](../tickets/web-polish-011/findings.md) raised projected overview coverage from 13 to 42 of 80 calls without extra requests. The default terminal card stayed at 67.

## Verification

The audit matched 72 rated goals to 147 replay references across 472 logged actions. Pilots, restarts and extra opens did not add ratings. The 12 controlled prompt pairs tested duplicate detection, not production frequency. The simulator proof, reproduction checks, ten live-activity browser checks and offline decision page at four widths passed. The deck embeds selected frames; full runs remain ignored.
