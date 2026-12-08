# 03 · The session screen

Angle: the conversation, readout, summary and composer. Sources: `web/app.js` (`renderDetail()` 1870–2066, `turn()` 1718, `requestBlock()` 1442, `questionForm()` 1374, `composer()` 1509, `cardBody()` 2496), `web/app.css` (420–580, 660–700), the live app at 1440, 900 and 390 wide (dark), and seven real sessions opened by URL. New screenshots: `shots/session-*.png`. I did not send, stop, answer or mark read. I only filled one draft through script and then cleared it.

## 1. Verdict

The parts of a turn are well made: the prose type, the user bubbles, skill chips, the compaction rule, the live activity line, Steer/Queue/Stop and the readout are calm and correct. The weakness is structure. The transcript is a flat stream of messages. It has no turn unit, no record of what the agent did (tools, files, diffs, tests), and no end-of-turn summary. The request card often repeats the final message. So a reader can find what the agent said, but cannot see at a glance what it did or how long it took. Claude Code and Codex make that their main object. Space is the second problem: the phone loses about a quarter of its height to chrome and to a chip row that is mostly noise, and the desktop summary is a narrow column of mostly folded keys.

## 2. Findings (ranked by impact)

**F1. A turn has no shape: you cannot see what the agent did, only what it said.**
Where: `session-desk-orch-full.png`, `session-desk-orch-notes-open.png`, `renderDetail()` app.js:1937–1972.
Notes written between tool calls fold into `8 notes ›`. Tool calls never appear in the transcript. They show only as the live line while the agent runs, and later under the summary's folded LOG. A finished turn therefore reads as "`8 notes ›`, then a long answer". You cannot see that it ran 40 tools, edited 12 files and ran the tests for 6 minutes. When you open the fold, eight muted 13px paragraphs appear with no tool lines between them, so the story ("ran tests → critic → fixed 7") loses its anchors.
Why it matters: "What did it do?" is the second question after "what does it want?". Today the only answer is the agent's own prose.
References: Claude Code desktop's default **Normal** view collapses tool calls "into summaries, with full text responses". **Verbose** shows every tool call and step, and Ctrl+O cycles the views (code.claude.com/docs/en/desktop, "Switch view modes"). Claude.ai and Codex show a one-line "Worked for 6m ›" style header per turn that expands into the step list. I did not verify Codex's exact wording live.

**F2. No changed-files or diff surface.**
Where: the whole screen. The summary shows WHERE (repo, branch) but no "+42 −18" figure and no file list.
Why it matters: most Ready handoffs here say "merged / PR #32 / tests pass". To review, the user leaves for GitHub or the terminal.
References: Claude Code desktop and web put a **Changes** card in the session details panel with line counts. A click opens a file-by-file diff that takes line comments (desktop docs, "Review changes with diff view"; claude-code-on-the-web docs). Codex mobile lets you "inspect changed files and diffs from your phone" (developers.openai.com/codex/mobile). Product decision needed: Hub never reads conversations or runs Git for analytics. A diff surface would need a producer-supplied changeset or an explicit, read-only Git read. Scope call.

**F3. The request card repeats the final message, and Evidence is dead text.**
Where: `session-desk-orch-end.png`, `session-phone-map-end.png`, `requestBlock()` app.js:1442–1486.
The answer ends "Rollback steps are in the install notes: /Users/…/workflow-display-install.md". Directly below, the Ready card says the same thing again, and EVIDENCE prints the same 110-character path. On the phone, path, card and Evidence take a full screen. Evidence is a `<p class="path">`. A PR URL there (`https://github.com/masta-g3/homepage/pull/32`) is neither a link nor copyable with one tap.
Why it matters: the card should be what you act on, but the eye reads the same facts twice before it reaches the action.
Reference: Claude's permission and approval prompts are a separate, compact docked panel with the action buttons, not a second message in the transcript.

**F4. The question form is long, has no progress cue, and Send sits at the very end.**
Where: `session-phone-logi-full.png` (about 3 screens for 3 questions), `session-desk-logi-end.png`, `questionForm()` app.js:1374.
Each option shows its whole description in 13px muted text. Previews are 12px mono and clipped sideways on the phone (the table cuts off at "carrie", "26.0%"). "Send answer" is a flat bordered box at the end. It is disabled until every question has an answer, and nothing says "1 of 3 answered". The readout says only `? Question`. The question header ("004 POLICY — 1 OF 3") is the only position cue, and it scrolls away.
Why it matters: this is the main reply path. On the phone the user scrolls three screens, cannot see the Send state, and cannot tell which question is still open.
Reference: Claude's AskUserQuestion UI shows one question at a time with tabs or step dots, and a sticky Submit.

**F5. The phone loses about 26% of its height to fixed chrome, and the chip row is mostly noise.**
Where: `session-phone-*-end.png`. Measured: band with readout 101px, dock 119px, on an 844px viewport.
The chip row is always there. It holds `Mark read` and `refresh name` (a configured shortcut in lowercase, unclear what it does) and sometimes `Next: /execute`. `refresh name` is the most prominent element above the composer on every session, even when it is useless.
Why it matters: 4–5 lines of transcript are lost on every screen. The reply box is one line tall (placeholder font 16px in a 44px box), so the chrome is not the composer itself.
References: Claude mobile and Codex mobile keep a single composer bar, with suggestions inside the empty box as ghost text (desktop docs, "Accept a suggested prompt") or behind a `+`.

**F6. Tables and long paths read poorly at phone width.**
Where: `session-phone-dq-detail.png`, `phone-chat.png`, `session-desk-orch-end.png`.
A 4-column table squeezes into 358px. "What it does" wraps one word per line, and one row is 8 lines tall. The CSS allows sideways scrolling (`.md-table overflow:auto`), but the table never overflows because the cells wrap. Long inline-code paths break at hyphens over 3–4 lines, and the LCD wash breaks on every line, so the paragraph looks ragged.
Why it matters: agents here love tables (ticket lists) and absolute paths.
Reference: Claude renders wide tables with a minimum column width and sideways scrolling. Long paths sit in a scrollable chip or are shortened with the full path on hover or copy.

**F7. The desktop summary wastes its column and is far from the action.**
Where: `session-desk-orch-end.png`, `desk-running.png`, `cardBody()` app.js:2496.
The 300px margin card holds the ticket line, WHERE, `LOG ▸` and `DETAILS ▸`. Each folded key is a 44px row with roughly 30px gaps. Under the three buttons the column is empty for about 600px. LOG holds the real tool history, but it is folded and far from the transcript it explains. On the tablet the drop-down covers the request form (`session-tablet-logi-summary.png`). WHERE right-aligns the value `plaza` away from its label there, a layout bug.
Why it matters: on desktop the only place that could answer "what did it do" is folded and disconnected from the turn.
Reference: Claude Code desktop's session details panel is a set of cards: environment, **Changes** with counts, running tasks, and **Context** with a breakdown. Each card is useful at rest (desktop docs, "See session details").

**F8. Time and duration are hard to read.**
Where: centered `12:01 AM` stamps only after 5-minute gaps (`TIME_GAP_MS`, app.js:11). The live line shows `13 tools · 1m`, but that figure disappears when the turn ends.
Why it matters: "when did it finish, how long did it work" is basic supervision data. A finished turn never says it ran for 38 minutes.
Reference: Claude.ai and Codex keep "Worked for Xm" on each finished turn.

**F9. Transcript history renders a question and its answer as raw text.**
Where: `session-desk-orch-full.png` (middle), `session-desk-step-detail.png`.
A past question appears as a Markdown numbered list with "(Recommended)" inline. The "Your answer" bubble then repeats the whole question text plus the chosen label. The chosen option is not marked in the list.
Why it matters: history should read as "asked X → you chose B". Today it is two walls of text.

**F10. Smaller readability notes.**
- The desktop measure is about 83 characters per line (the turn body is 664px at 16px, because `--measure: 68ch` uses the wide `0` glyph). That is above the 60–75 comfort band. The phone is fine at about 48.
- Folded notes use 12px italic muted text (`.notes`). They pass contrast at 6.3:1 but are the least visible thing on screen, although they hold most of the work story.
- Interim notes are 13px muted text and the final answer is 16px. The step down works (keep it), but opened notes have no left rule or indent to group them under their fold.
- The live line shows raw shell commands (`bash cat > shoot2.mjs <<'E'`). That is accurate but noisy. A verb plus target ("Writing shoot2.mjs") reads faster. Producer data limits this.
- Loading state: only the text `Loading…` (app.js:1907). I could not catch it live because loads were too fast to screenshot.
- After a draft was typed on the phone, the 2-line text looked clipped in the box (`session-phone-running-typed.png`). This may be a screenshot timing artefact, so I did not verify it.
- "New messages ↓" pill: I scrolled up for 20 seconds while an agent ran and it did not appear. No new items arrived in that window, so this is unverified, not a bug.

## 3. Keep

- **The readout line**: one LCD strip with state, step place, task meter, CTX cells and the model at the right edge, and a measured drop order. It is denser and more honest than any reference header. Keep "each fact once".
- **Prose type**: 16/24 on tablet and up, 15/22.5 on the phone, and system sans for prose with mono only for codes. Agent Markdown (headings, nested lists, inline code on the LCD wash, code blocks) reads cleanly in both schemes (`session-desk-sec-detail.png`).
- **Interim versus final**: notes between tool calls step down and fold, and the reply that ends the turn stays full size. That is the right instinct. It only needs tool anchors and a turn header (F1).
- **The composer state model**: an idle box sends. A running box with nothing typed shows only **Stop**, and with text it shows **Queue** and **Steer**. The placeholder names the choice ("Steer now, or Queue for later"). This matches Claude's "type a correction… without stopping" plus stop button, and is clearer than both references.
- **Use as reply** prefills and never sends. **Recommended** badges come only from producer markers.
- **Skill and file chips** in user bubbles (`/ workflow-orchestrator`). An invocation alone gets no bubble.
- **The compaction rule** ("Context compacted from 334k tokens") as a quiet hairline.
- **Follow logic**: a long new message starts under the band instead of jumping to its end (`followTranscript()`).
- **The `?N ›` key** in the band to jump to the next request. This is the daily loop and unique to Hub.
- Keycap controls, 44px targets, color roles (warning = request, success = live only), and the CSP-safe meters.

## 4. Opportunities

| # | Direction | Size | Decision needed |
|---|---|---|---|
| O1 | **Turn header**: a one-line "Worked 6m · 41 tools · 8 notes ›" that folds the notes and the turn's tool calls together into one disclosure, in time order. The final answer stays open. While running, the live line becomes this header in its open state. | M | Needs a per-turn tool list in the conversation read (today tool calls are only in the heartbeat `activity` and card LOG). Must stay within "never read tool output": names and one argument only. |
| O2 | **View density toggle** (answers only / with steps), remembered per device, as Claude's Normal/Verbose. | S after O1 | Whether it is a global setting or per session. |
| O3 | **Request card as the turn's footer, not a second message**: when the final message already contains the text, show only the head, Recommends and actions. Make Evidence a link or a copy chip, with a shortened path (`…/agent-work/workflow-display-install.md`). | S | Rule for dedupe (exact text, or always compact). |
| O4 | **Question form, one question at a time on the phone**: step dots "1 · 2 · 3" with answered ticks, descriptions clamped to 2 lines with a tap to expand, and Send docked (sticky) with "2 of 3 answered". Desktop may keep the full form with a sticky Send. | M | Whether paging changes the answer semantics (it should not). |
| O5 | **Slim the phone dock**: move Mark read and shortcuts into one `⋯`/`+` chip or into the empty box's ghost suggestion, and show the strip only when it holds Next or a step. Optionally merge the readout into the band on scroll. | S–M | Which chips must stay one tap (Mark read is in the daily loop). |
| O6 | **Changes card** in the summary (+/−, file list, PR state) and a read-only diff view. | L | Data source (producer-supplied vs Hub Git read); this is a scope change against current boundaries. |
| O7 | **Summary at rest is useful**: open the newest LOG entries by default (3 lines), drop the empty folded rows, and on desktop fill the column (context breakdown, subagents). Fix the right-aligned WHERE value at tablet. | S | None beyond "each fact once". |
| O8 | **Tables and paths on the phone**: a minimum cell width (~12ch) with sideways scroll, a scroll fade cue, and long paths as one non-wrapping scrollable code chip or shortened with copy. | S | — |
| O9 | **Turn metadata**: a finish time and duration on every final answer (muted, right of a hairline), instead of only gap stamps. | S | — |
| O10 | **Answered questions in history**: render as the asked question with the chosen option ticked, and drop the repeated question text from "Your answer". | S | Needs the answer's option index in history (check the bridge data). |
| O11 | **Desktop measure**: cap prose at about 70 average characters (`--measure` ≈ 60ch, or a px cap) and let code and tables use the full column. | S | — |

## 5. Open questions

1. Is a per-turn tool list (names and one argument, no output) acceptable in the transcript read, or must tool activity stay heartbeat-only? O1, O2 and F1 depend on it.
2. Is any diff or changed-files view in scope for Hub, given "Hub never reads… for analytics"? If yes, from the producer or from Git?
3. Should Mark read stay a visible one-tap chip on the phone, or can it move behind the request card (for example "Done" on a Ready card)?
4. What does the `refresh name` shortcut do for the user, and should configured shortcuts show on every session?
5. On desktop, should the summary column stay fixed beside the chat (Claude-style rail) or become an on-demand panel, which gives the prose column more room?

Not verified: the loading and empty states live, the "New messages ↓" pill, the queued-reply state and whether it can be withdrawn (Claude allows ✕ to take a queued message back), the light scheme on these screens, and Codex's live turn UI (I used docs only, no account).
