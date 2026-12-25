# Web app, second round

**Goal:** The web app is quicker to work in, shows what it hid before, and starts sessions as well as the terminal does. Input: the approved proposals A to G in `agent-work/decks/web-polish-gaps.html`, the maintainer's own list, and pending tickets on the same screens.

## Acceptance criteria

- Each approved proposal and each item of the maintainer's list works at phone, tablet and desktop size, in a light and a dark theme.
- Where the terminal has the same need, it has the same feature in its own form, or the plan says why not.
- Simulated users complete the changed flows, and no flow gets slower or less clear than before.
- All unit tests and browser checks pass. The result is installed on the maintainer's Hub, and one PR is ready. Only the maintainer merges it.

## Decisions (maintainer, 2026-12-24)

- Build A to G of the gap review. Hold H (starting points for new sessions).
- Also: a double-click on a session in the desktop list opens its conversation. New session offers the saved groups (favorites). Command+Enter sends from a preview. Better questions and answers in the chat. The last prompt where it is still missing. **Conversation** is more prominent on the overview, because people enter sessions often.
- New session starts in recent repositories, current sessions, favorites, or any folder on the Mac chosen in a folder browser. This replaces the maintainer's first answer (known folders only); he needs it often.
- A helper's page shows more: full task, model, time, work, cost and result.
- The opened work of a turn shows notes and tool calls well, with every detail on demand. The conversation stays the focus.
- Include the pending tickets that touch these screens, the changed files view and the web theme picker.
- When all is tested: install it, keep the PR open.
- OpenAI models are not available: every worker, reviewer and tester is Claude Opus 5.6, thinking high.
- The maintainer is asleep. The parent decides open points that can be reversed and lists them in the PR.

## Decisions (parent, for the maintainer)

- Approval A reverses the flat look for secondary actions only: one quiet outline. Still one filled button per screen.
- Approval B reverses the rule that Hub never sends picture data back to the page. The limits stay: read on demand from the live bridge, size-capped, page memory only, never in the heartbeat, registry or browser storage.
- Approval C lets Hub read one new file: the result file a helper names in its own heartbeat. Nothing else of the conversation on disk.
- Changed files: Hub reads Git itself, read only and only when asked, with the safe Git runner that Review diff already uses. A producer snapshot would need changes in other tools.

- Finished helpers stay listed in memory only, at most 20 per parent, until the parent or Hub goes away. Keeping them over a restart would need a new store.
- Order: 001, 002 and 003 first. Then 006, 007 and 008, and 004 after 003. 005 last.

- Work details reverses the rule that Hub never sends tool output: one call at a time, only when opened, size-capped, page memory only.
- Added on 2026-12-24 while building: 009 after 003; 005 stays last, after 009 too.

## Rules for every ticket

- The look is `docs/STRUCTURE.md` **Web page look**. Phone and desktop count equally. A phone header row has no room for another key.
- An older bridge (a session not reloaded since the update) must work as today, without an error message.
- 1.5 seconds stays the detail refresh. No new background reads.
- Tickets run at the same time and all touch `web/app.js`: make small, local edits, and new code in one block near its feature.
- `docs/WEB.md`, in-app Help and `docs/STRUCTURE.md` change in place, in the ticket that changes the behaviour.

## Tickets

- `web-next-001` Clear actions: works when actions look like buttons and the ways into a session are fast. A, F, double-click, Command+Enter, Conversation. Closes web-022.
- `web-next-002` Web session form: works when favorites, several repositories and worktrees start from the web.
- `web-next-003` Richer conversation: works when questions with answers read as one block, sent pictures show, and long answers open at their start. B, E.
- `web-next-004` Finished helpers: works when a finished helper's answer is readable on both surfaces. C. Closes subagents-002. Blocked by 003.
- `web-next-005` Live answer: works when text appears while the agent writes it. G. Blocked by 003, 004, 006 and 007.
- `web-next-006` Changed files: works when changed files and coloured diffs show on both surfaces. D. Closes changes-001.
- `web-next-007` Session feedback: works when the card shows the last prompt, and Compact and Stop say what happened. Closes web-016, web-018, web-026, web-nav-001.
- `web-next-008` Web theme picker: works when a theme chosen on the web is the theme everywhere. Closes web-038.
- `web-next-009` Work details: works when an opened turn reads as a timeline and each call opens to its command and output. Blocked by 003.
- `web-next-010` Flow check: works when test users finish every new flow and their real problems are fixed. Its simulator part runs early; the rest after 004 and 005.

## Out of scope

- H, a changed Back order between sessions, syntax colours.
- Push, merge or release of `main`.

## Result (parent orchestrator, 2026-12-25)

All ten tickets are merged into web-next-integration, PR #52. Only the maintainer merges it.

- 2,524 unit tests and 581 browser checks pass. Questions, pictures, New session with a favorite and a worktree, and Changed files are proven on a real Pi session; so are live text, tool calls, compaction and Stop.
- Test users, round 1 (12 people, 56 goals): all goals finished, 11 of 12 would keep paying. 22 findings accepted and fixed. Round 2 (6 people, 27 goals, after the fixes): all goals finished, all 6 would keep paying; the keyboard answer fell from about 35 actions to a handful. Seven last findings fixed.
- Three reviewers read the whole change. The serious one: a repository's own Git config could run a program when Changed files opened. Fixed, with tests, and tried again by the parent with six hostile settings.

Left, without tickets: a key to open a finished turn's work; the summary's "nothing reported yet" beside a result; the few lines left on a phone held sideways; the All actions list changing while it loads; showing the running text of a message that continues after a tool call; H of the gap review stays on hold.
