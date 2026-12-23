# Web polish epic

**Goal:** The web app looks and moves like a commercial app that people pay for, and still reads as the sibling of the terminal dashboard.

## Acceptance criteria

- The maintainer approves the visual changes from before/after mockups in a real theme, and the shipped screens match them.
- The same matched screens win a blind before/after comparison at phone and desktop sizes, or each exception is fixed or listed.
- Every root cause accepted from the flow study is fixed, and a repeat run of the affected flows no longer reports it.
- The existing browser checks (touch size, contrast, sideways scroll, theme sync) pass.

## Decisions (maintainer, 2026-12-22)

- Fixed: the bundled terminal font, theme sync with the terminal, the overall feel.
- Free to change: layout, spacing, alignment, panels, headers, rows and components. The study also explores a new look within those limits, so the mockups show a rework and a bolder option.
- Visuals first, light UX, no new features, except fixes for the known friction below. Other feature ideas go to the closing review or to their own tickets.
- Phone and desktop count equally: draw both before approval.
- Approve mockups first, then build only the approved groups.
- The flow study runs after the stage 1 fixes land.
- Fix the lost state colours first (005), so the before images start from the right colours.
- Compare the same six scenes before and after: crowded Inbox, passive request preview, opened question, running conversation, sparse summary, dialog. Use the maintainer's theme, catppuccin-latte, plus one dark theme.
- "Rework" aligns everything to one reading column. "Bolder" changes the structure: one continuous header, an explicit decision area and an anchored side panel. Both show the same content and features.
- Commercial references: public images, and empty new chats in the installed Claude and ChatGPT apps, cropped. Keep these images out of Git.
- The run stops for the maintainer twice: at the mockup groups, and at the flow fix plan. Only the maintainer merges the PR.
- Approved on 2026-12-22 from the mockups: A Rework, B to E Bolder, F Rework ("Recommended" in the deck), with a main sheet whiter than the theme's page in light themes. This reverses three web-quiet decisions: the recessed readout strip, the request stripes and the summary rail from 1440.
- When a build ticket and the deck differ on a visual value, the deck wins; on behaviour, the plan wins. Where the real page needs something the still pictures do not show, follow the same rules of type, space and tone.
- No `--secondary` token. Use `--muted` wherever findings.md or mock.css says secondary: it is 4 to 6% stronger, looks the same and is contrast-checked for every theme, also custom ones.
- Codex quota (maintainer, 2026-12-22): Astra builds until 10% of the week is left; then Claude Opus finishes the build tickets and the rest is kept for the Terra testers.
- Previews have the conversation's model picker (maintainer, 2026-12-22, `c002b5b`). This replaces the line in 007 that previews have no model key. Keep it when merging.
- Ticket workers run on gpt-6.3-astra; an independent astra challenges the main design decisions.
- Flow fixes (maintainer, 2026-12-23): build all eight groups of the flow study, A to H, including F, which the study recommended to hold.
- Next request is a queue and keeps advancing; a session the reader picked stays open after an answer. On the web, subagents are called Helpers.
- Claude Opus builds 012 to 014: Codex stood at 11% of the week when they were planned.
- Findings must name the underlying cause and the screens it affects. A problem seen in one scenario only is not a design rule.
- The December web research and the web-quiet decisions are input, not limits. Say so when a proposal reverses one.

## Test seams

- The browser checks and their screenshot runs over the fixed fleet.
- A disposable Hub with real Pi sessions for simulated users; never the live Hub.
- The blind before/after judging method in the development guide.

## Tickets

- `web-polish-001` Static UI study: works when ranked visual gaps, their causes and before/after mockups for phone and desktop are ready for approval. Blocked by 005.
- `web-polish-002` Flow study: works when GPT Terra testers have run varied micro flows with visual capture, and their reports are merged into root causes and an improvement plan. Blocked by 001, its fix tickets and 004.
- `web-polish-003` Commercial gap review: works when the largest remaining gaps to a paid app are ranked as proposals. Blocked by 002 and its fix tickets.
- `web-polish-004` Live activity: works when live notes and tool calls stay in view without jumps, and the overview shows the live call. Takes known friction 3 and the first cause of 2. Done.
- `web-polish-011` Live call gaps: works when the calls each surface misses are measured and a fix is recommended. Takes the rest of known friction 2. Its result joins the plan of 002.
- `web-polish-012` Stay after answering: works when a session the reader picked stays open after an answer and shows what was accepted, while Next request still moves through the queue. Flow groups A and C. Blocked by 002.
- `web-polish-013` Find your way: works when Search finds loaded prompts, rotation keeps the reader's place, and Actions, Helpers and Board are visible by name. Flow groups B, D, E and F. Blocked by 002.
- `web-polish-014` Overview context: works when the web overview shows the last prompt and both surfaces name the three latest finished calls. Flow groups G and H. Blocked by 002.
- `web-polish-015` Merge prompt editing: works when the prompt editing and fork links from `main` (PR #49) work in the redesigned app and follow its look and navigation. Blocked by 012 to 014.
- `web-polish-006` Quiet navigation: works when text tones differ in every theme and the navigation matches the mockup. Group A and the shared tokens.
- `web-polish-007` Session sheet: works when preview and conversation share one centred column and the fixed summary column is gone. Group C. Blocked by 006.
- `web-polish-008` Inbox rows: works when rows match the mockup and keep order, folding and title fitting. Group B. Blocked by 006.
- `web-polish-009` Decisions and replies: works when questions, handoffs and the reply box match the mockup in every state. Groups D and E. Blocked by 007.
- `web-polish-010` Dialogs and views: works when dialogs match the mockup and no screen keeps the old look. Group F. Blocked by 007 and 008.
- `web-polish-005` Theme colours: works when state colours keep the theme's hue and still pass contrast in every installed theme.

## Known friction (input to 002)

Reported by the maintainer on 2026-12-22. Examples of what the study looks for, not its full scope. Testers must not be told about them, so an independent report counts as confirmation.

1. **The overview lacks your last prompt.** It shows the agent's latest message but not the directive it answers. While the agent works on a new prompt the overview has no message at all, because the old answer is dropped. Check how often the prompt only repeats the ticket or goal, how to shorten long prompts and skill commands, and whether the terminal card needs it too.
2. **Live activity looks stuck or skips steps.** Causes read from the code, not yet reproduced:
   - The overview moves the live tool call into the folded Details when the session reports a "Doing" label. The terminal card shows both. The label changes rarely, and 27 of 37 live sessions carried one, some of them out of date.
   - Every surface samples only the latest tool call: the agent publishes at most every 750 ms and the Hub reads once a second. Shorter calls never show as live. The published list of recent calls could fill the gap, without faster polling.
   - The agent's thoughts are never sent. "Thinking" is a fixed word, and the note under it changes only when the agent writes a new one.

   - In the conversation, Pi's bridge names only the first 30 calls after each note and then counts the rest, so an open list stops naming new calls during a long run without notes (found in 004).

   Reproduce with a scripted agent that runs fast, slow and parallel calls. Compare calls run with calls shown in the web overview, web conversation, terminal card and Pi itself. Record delay, requests and CPU before and after any change. Do not fix it by polling faster without that evidence.
3. **The conversation jumps, or new activity lands off screen, while the agent works.** Reproduced on 2026-12-22 with the browser check fixture at phone and desktop sizes, reading a running turn:
   - Opening the tool list turns off following, even at the end of the page. Every later note and tool call then lands below the screen, behind the "New messages" key.
   - The newest note replaces the one before it. When a short note replaces a long one, the page shrinks and moved about 800 px up in one step under the reader. The next long note moves it again.
   - A note taller than the screen also turns off following, so the next long note is not followed.

   Plain following works: with the list closed and notes that fit the screen, new text stayed visible in every run.

   Wanted: live text stays in view in a stable place as it is replaced, an open tool list keeps following until the reader scrolls away, and a reader who has scrolled away is never moved. Check the smoothness of the change too, not only the final position.

## Not yet specified

- Nothing open.

## Out of scope

- The web theme picker: a feature, tracked on its own in the `web` epic.
- Refinement ideas handled in other sessions, such as conversation branching. Check for overlap in the web files before each build ticket.
- Visual changes to the terminal dashboard. Note any finding that also applies there.

## Run state (parent orchestrator, 2026-12-23 10:20)

- Merged and pushed on web-polish-integration (`6b75901`): 001, 002, 004 to 014. 2,319 unit tests and 363 browser checks pass. Draft PR #47 is open.
- `main` moved to `e6fc5c0` (PR #49, prompt editing and fork links on both surfaces). 015 merges it: 22 conflicts in 9 files, and new controls in the old look.
- Running next to it: GPT Terra testers repeat the affected flows on the current build. Then the blind before/after comparison: "before" is `0838826` in /tmp/ab-before, pictures from `agent-work/tickets/web-polish-001/study.mjs`.
- After that: 003 (proposals only), a final code-critic on the whole diff, CHANGELOG, README images, PR text, mark the PR ready.
- Codex week: 10% left, kept for testers. Claude Opus builds.
