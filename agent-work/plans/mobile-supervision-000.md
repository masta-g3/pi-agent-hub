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

- Keep the unpublished local preview commit and pending edits outside this run. Only the parent updates this document; use the integration copy for current decisions.
- 003/004: Require an ordinary caption for 1–4 PNG/JPEG/WebP screenshots. Keep images out of slash commands and questionnaires. Resize locally. Pi may retain sent content. Accepted means Hub dispatched all blocks together to Pi, not that the model received them; keep Send, Steer and Queue. `interaction.canSendImages` gates UI and 003 documents its image-only transport for 004.
- 005/006: Keep deferred parents in their normal runtime tier, with muted time and a Later · N filter. Exclude that request from For you, request counts and Next request. A new request overrides deferral at once.
- 001/005/006: Each running surface may remind once on observed expiry, subject to existing delivery rules and device choice. Manual wake and restart after expiry resurface silently. No catch-up queue. Use the exact snooze revision, not just its deadline, for stale wake protection.
- 006: GitHub main now includes split Inbox ready actions (2b6d0b0). Keep the primary action, archive shortcuts and preview identity; Later and Wake are secondary controls there too. Two tests also failed on an isolated export of that main commit. The user approved test selectors only: locate Question in `.preview-band` and Mark read in `#request-pane`, preserving all behavior assertions. Both checks now pass. No application fix was needed.

## Integration checkpoint

001–005 integrated into draft PR #46. Next: 006 controls and reminders on the updated integration branch, then combined verification and integration review. Keep 005’s Undo and no-ID read discoveries outside this feature.
- 002 includes desktop previous/next turn keys outside typing. All UI tickets require named passing browser checks, not a successful skip. Verify the merged app with `npm test` and `npm run test:web` sequentially before PR readiness.
