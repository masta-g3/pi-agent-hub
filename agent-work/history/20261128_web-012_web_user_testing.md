**Feature:** web-012 → Web user testing
**Branch:** `web-012` from `web-integration` (PR target `web-integration`)
**Epic doc:** `agent-work/plans/web-000.md`

# Web user testing

Tester agents (`openai-codex/gpt-6.1-terra`, Playwright CLI, no repository access) ran 12 user stories against a disposable Hub with real Pi sessions at phone 393×852 touch, iPad 810×1080 touch and desktop 1440×900 mouse and keyboard, in light and dark. The orchestrator recorded findings in `agent-work/tickets/web-012/findings.md` (with tester reports and 9 screenshots); this ticket fixed the findings marked Fix. The disposable-Hub recipe is now in `docs/DEVELOPMENT.md` ("User-story testing against a disposable Hub").

## Outcome

- Three rounds. Round 1: all stories at every size. Round 2 confirmed F1–F5 and F7–F9 on real sessions and found F19. Round 3 confirmed F19 and F6 on a real session. Every story completed at every size it applies to, apart from the listed questions F11–F16.
- Stop, Compact (accepted and refused), model and effort, and Reload were each confirmed on a real session with receipt text (see findings).
- Teardown checks passed: no leftover process, registry row, tmux session or credential link; the live profile's package list is unchanged.

## Fixes (each with a check that fails without it)

- F1: on a phone, pressing Stop, Send, Queue or Steer with the reply box unfocused did nothing: the button's focus showed the tool row, the dock grew and the button moved before release. The tool row now shows only for the reply box's own focus (`.compose:has(textarea:focus)`), and one `keepDockFocus` pointerdown handler on `.dock` keeps focus where it is for every dock button (composer buttons and chips). Check uses a real press (`press()`: down, 100 ms, up), and covers keyboard focus on Send.
- F2 (predates the epic): a question asked after another tool call in the same turn stayed `running`. Heartbeat refreshes and lifecycle transitions now use the state current after the theme await; `publishLifecycle` sets the state before the await and skips its write when a newer transition took over.
- F3: one "Send answer" / "Send N answers" label, disabled until every question has an answer.
- F4: list rows show the group, muted, when the fleet has more than one group.
- F5: the model receipt names model id and effort; the summary's model line shows the full id; readout and keys keep the short tag.
- F6: `/compact` waits up to 2 s for Pi's `onError`/`onComplete` and rejects with Pi's reason ("Nothing to compact (session too small)"); otherwise accepted. No live compacting state.
- F7: the subagent list opens DONE when nothing runs, until toggled.
- F8: a parent's summary model line opens the model panel.
- F9: the tablet step is 760 (`TABLET` in `web/app.js`, `(min-width: 760px)` in CSS, checks and docs), so portrait iPads get the tablet layout.
- F10: a starting session says "Session is starting…".
- F19 (in `main` since cf88964): every bridge read of a branch holding a compaction failed with "Invalid interaction response". `CONVERSATION_ROLES` in `src/core/conversation.ts` is now the single role list for `ConversationItem["role"]` and the response validator, which also checks `interim`. Test reads every item shape through `requestSessionInteraction`.
- Deferred checks added: search IME keys, an answered question not reappearing on its list card, blocked storage, searching for the open session.

## Discovered Work

- F11: one question card fills a phone screen; later questions sit far below (list design change).
- F12: Enter adds a line on touch devices; an iPad with a hardware keyboard expects it to send (earlier maintainer decision).
- F13: New session offers one repository twice (`/tmp/…` and `/private/tmp/…`): repo history does not resolve symlinks.
- F14: "Accepted" after Reload does not say the reload finished (needs an extension signal).
- F15: the focused phone dock is four rows; candidate: Mark read in the chip row.
- F16: after Stop, queued messages return to Pi's editor without a sign on the page (Pi behaviour; design decision).
- Busy-to-idle tap race (review): if Pi goes idle while a finger is down on Queue, the composer is rebuilt and the tap is dropped; the draft stays. Candidate fix: keep the pressed control until release, then dispatch the original delivery to the original target.

## Guidance recorded

- `docs/DEVELOPMENT.md`: real press for button checks; bridge roles, fields and kinds tested through `requestSessionInteraction`; the disposable-Hub recipe (`env -i`, not `env -u TMUX`, since inherited `PI_AGENT_HUB_*` variables make a test parent a read-only subagent).
- `docs/STRUCTURE.md`: heartbeat writes use the state current after asynchronous preparation.

## Verification

`npm test` (1957 pass) and `npm run test:web` (all pass, no skip warning). code-critic: two passes, clean after fixes. docs-critic: one pass, accepted findings applied.
