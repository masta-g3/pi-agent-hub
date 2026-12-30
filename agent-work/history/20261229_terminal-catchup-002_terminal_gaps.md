# Terminal gaps

**Feature:** terminal-catchup-002 → Terminal gaps
**Session:** 01a2c5b7-41cd-7458-8e85-e7895d15a73c
**Worktree:** `/Users/manager/.local/share/agent-worktrees/terminal-catchup-002-666b89f00189/hub`, branch `terminal-catchup-002` (record: `/Users/manager/.local/share/agent-worktrees/terminal-catchup-002-666b89f00189/worktree.json`)
**Start branch:** main
**PR target:** main

## What You'll Get

Approved 2026-12-29, with two notes: keep the restart warning short, and make sure `K` / `J` are free.

**Changes:** five gaps between the terminal dashboard and the web app close.

1. **Reply takes several lines.** Pasted line breaks stay, and `Ctrl+J` adds one. `Enter` still sends. An earlier message brought back with `↑` and text put back from `KEPT` keep their lines too.
2. **`K` / `J` in Conversation** go to your previous / next prompt. Pi has its own keys for this (`Ctrl+Shift+↑` / `↓`), only in its fullscreen mode; the dashboard has none. `K` loads older messages when it needs them; `J` after your last prompt goes to the end.
3. **Restart warns** in a few words when it stops a working agent, and counts the working ones for "restart all".
4. **A subagent's question shows on its parent's card** in place of its task, in the terminal and in the web session page's Subagents list.
5. **One name for a link:** the key says `View PR #42`, as the row does.

**Looks like:**

```
1 REPLY, before                         after
  REPLY · Fix cart · Send               REPLY · Fix cart · Send
  …rst: cart.ts second: total.ts█       Check these two:
                                        - cart.ts
                                        - total.ts█
  Enter Send · Esc Keep draft           Enter Send · Ctrl+J New line · Esc Keep draft

2 CONVERSATION, status line
  Conversation focused · Tab Focus · K/J Your prompts · PgUp/PgDn Read · c Hide

3 RESTART, before                       after
  target  Fix cart                      target  Fix cart
  r resumes this session; n starts      Working now: r and n stop its turn.
  a new conversation.                   r resumes this session; n starts a new conversation.
  a restarts every Active session.      a restarts every Active session (3 working).

4 CARD, before                          after
  SUB   scout · Read the cart code      SUB   scout · ? Which cart should I read?

5 CARD KEYS, before                     after
  V Open site                           V View PR #42
```

With nothing working, the Restart dialog reads as it does today. The web list reads `scout  ? Which cart should I read?`.

**Adds:** nothing new.
**Removes:** the one-line reply editor, and the code that flattens recalled and kept text. Ticket `nested-subagents-002` is covered here and closes with it.
**Not included:** line breaks in typed answers and notes, which stay one line on both surfaces; a searchable prompt list; model change, images or writing to subagents in the terminal.

## Acceptance Criteria

- [x] A pasted multi-line reply shows its lines and reaches Pi with the same line breaks.
- [x] `Ctrl+J` adds a line and `Enter` sends, with Send, Steer and Queue.
- [x] A long reply stays usable from 30 columns up: the cursor and the keys stay in view.
- [x] `↑` moves up a line, and at the start of the text brings back an earlier message with its lines.
- [x] Text put back from `KEPT` keeps its lines.
- [x] `K` / `J` go to your previous / next prompt in Conversation, also past the loaded messages.
- [x] A configured shortcut on `K` or `J` keeps its key.
- [x] Restart warns only when an agent works, and counts the working ones for "restart all".
- [x] A parent's card and the web Subagents list show the question of a running subagent that asks, and its usual words again once answered.
- [x] The evidence action has the same name on the row, the card and in `:`.

## How it works

- **Reply** uses `editMultilineInput()` and `renderCursorRows()`, as the waiting-message editor does. `Ctrl+J` arrives as a line feed, which `isEnterKey()` also accepts, so it is matched before every Enter branch, including the short-screen fallback that opens Pi. The panel reports `inputWidth`, so the arrows move by the rows on screen. Recalled and kept text comes back exactly as written.
- **Prompt jumps** set the reader's anchor instead of scrolling, which stops at the last full screen. `K` past the first loaded prompt reads older pages until one has a prompt. The page being read is never the one dropped at the 1 MiB limit; prompts dropped there are skipped by `J`, which goes on to the end.
- **Subagent question** goes in `askingSubagent`, a field only the card reads. Rows, order, attention and notifications do not change. On the web an asking subagent goes before its siblings, with those it hangs under, before the list is capped.
- **Link name** comes from `evidenceAction()` everywhere; `open site` stays searchable.

## Decisions

- `↓` in a recalled message goes on from its start or end, as before and as on the web.
- The web preview keeps a subagent's question in both places: the top line has the Open link, the list shows who asks.
- A question from a subagent two or more levels deep can still be behind "Show N more" on the web.

## Verification

- `npm test` (2934), `npm run package:check` and `npm run test:web` pass.
- Tried in a disposable Hub with real Pi and a local provider at 120, 45 and 30 columns, with a real bracketed paste. The step chips, `KEPT` and a configured `K` or `J` are covered by tests only.
- Review fixed two bugs: `K` pressed again during an older-page read left a page request behind, and recalled or kept text lost its first line's indentation.
