# Mobile supervision

Make it easier to answer the right requests, find a past prompt, send a screenshot and defer a request from Hub. Keep the web app a companion to the terminal. Pi owns conversations and tmux owns process lifetime.

## Tickets

| ID | Outcome | Requires |
|---|---|---|
| mobile-supervision-001 | Per-device web alerts: all requests, questions and blockers, or off. Open the request preview from a notification. | — |
| mobile-supervision-002 | Jump to user prompts and back to the latest message in the open web conversation. | — |
| mobile-supervision-003 | Carry bounded image replies through the web route and Pi interaction bridge. | — |
| mobile-supervision-004 | Attach and preview screenshots in the reply composer on phone and desktop. | 003 |
| mobile-supervision-005 | Persist deferral of an exact request, not the session or its read state. | — |
| mobile-supervision-006 | Offer Later, early wake and expiry reminders across terminal and web. | 001, 005 |

## Boundaries

- Use Hub's existing attention, delivery, transcript, interaction, command and theme paths. No new services, runtime dependencies, native client, transcript index, file manager or general scheduler.
- Replies stay bound to the displayed conversation and bridge. Do not retry unknown delivery. Do not add writes to subagents. Never put image contents in Hub persistence, logs or push. Question forms stay text/choice only.
- A new request must never inherit an old request's snooze. Inspecting a preview is not a read or an answer. Notification preferences affect delivery, not what is in the inbox.
- Use isolated ticket worktrees for code, builds and checks. Test with disposable state and synthetic fixtures, never live Hub sessions, real push endpoints, actual personal screenshots or billed model calls. Do not install or deploy Hub. Do not run dist-rebuilding commands concurrently in one checkout.
- Start from GitHub main at 88c3aec via mobile-supervision-setup. Ticket branches target mobile-supervision-integration. One integration PR targets main. Only the user merges the PR.

## Decisions

- Use published `main` only, not changes from the local source checkout. The split preview is now part of published `main`.
- 003/004: Require an ordinary caption for 1–4 PNG/JPEG/WebP screenshots. Keep images out of slash commands and questionnaires. Resize locally. Pi may retain sent content. Accepted means Hub dispatched all blocks together to Pi, not that the model received them; keep Send, Steer and Queue. `interaction.canSendImages` gates UI and 003 documents its image-only transport for 004.
- 005/006: Keep deferred parents in their normal runtime tier, with muted time and a Later · N filter. Exclude that request from For you, request counts and Next request. A new request overrides deferral at once.
- 001/005/006: Each running surface may remind once on observed expiry, subject to existing delivery rules and device choice. Manual wake and restart after expiry resurface silently. No catch-up queue. Use the exact snooze revision, not just its deadline, for stale wake protection.
- 002: Desktop `J` and `K` move between prompts outside typing. Touch users have Jump to turn and Latest.
- 006: Keep the split Inbox’s primary action, archive shortcuts and preview identity. Later and Wake are secondary controls. The terminal drops the Later key before shortening primary labels. Tomorrow uses the host calendar; the browser displays the deadline in device time.
- 001/006: An alert tap waits for the list and detail to agree on the bridge instance. If a second screen defers a held ready handoff, keep only its displayed copy and completed diff in that exact pane. Drop stale evidence controls and late results.

## Integration checkpoint

All six tickets are integrated in [PR #46](https://github.com/masta-g3/pi-agent-hub/pull/46). The six plans are archived under `agent-work/history/`. The integration review’s two regression checks passed with the full browser suite (316 checks). The user-approved corrections to two outdated split-pane selectors preserve the behavior assertions on `main` at `2b6d0b0`. The phone comparison in `agent-work/tickets/mobile-supervision-006/` uses a fictional handoff at 390 × 844 with image input enabled on the candidate.

Outside this feature: Undo Mark read returns a snoozed request as due. A stale Mark read can hide a newer legacy request without an ID. Review those behaviors separately.
