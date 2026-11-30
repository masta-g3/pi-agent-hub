# Web app parity map

Sources: `inventory.md` (code inventory, both sides), `hunt-*.md` (three gpt-6.1-sol agents doing the same tasks in the dashboard and the web app on a disposable Hub, 2026-11-28), `notes.md` (maintainer feedback). Proposal column: **fix** = bug or friction, done regardless; **add** = missing function, maintainer picks; **out** = stays dashboard-only.

## A. Bugs and frictions (fix)

| # | Where | Dashboard | Web today | Proposal |
|---|---|---|---|---|
| A1 | Answer | Enter confirms, then sends when all are answered | Enter never sends; only the button | fix: Enter sends once every question has an answer |
| A2 | Answer | `1–9` choose, `Space` toggles, `←/→` question, `t` type, `n` note, `Esc` leaves | none; no visible focus after a choice | fix on desktop: same keys, visible focus, key hints on hover |
| A3 | Answer | per-question note everywhere | note only in chat form, not on the list card | fix: note on the list card |
| A4 | Skills | `↑/↓` choose, `Tab`/`Enter` complete, second Enter sends | Enter sent a literal `/` to the agent; Tab left the box | fix: same completion keys |
| A5 | Workflow chips | empty reply: `←/→` picks step, Enter sends it | chips only fill the box; on desktop one tester saw none | fix: Enter on empty box sends the picked step; chips always from the same rule |
| A6 | Reply | `Ctrl+U` clears; Steer "now" / Queue "for later" explained | no clear key; bare labels | fix: clear key; titles as visible hint text |
| A7 | Duplicates | one model line, one workflow strip | model ×3, context ×3, step ×3, SAID repeats the conversation | fix: each fact once per screen (readout owns step, context, model; summary drops its grid and CONTEXT row; SAID only where the conversation is not visible) |
| A8 | Model control | not present | bordered keys beside the reply box; top readout looks tappable but opens the summary | fix: see Decision 2 |
| A9 | LOG | three entries shown | one, then "Show 2 more" | fix: show three |
| A10 | Phone dock | — | four rows when focused; chips clip | fix: Mark read joins the chip row; chips scroll with a fade (web-017) |
| A11 | Question cards | three terminal rows | 77% of a phone screen each | fix: first open, rest folded to title and ask (web-020) |
| A12 | Help on touch | footer `? Help` | `?` key only; no touch entry | fix: a help entry in the list header menu |
| A13 | Summary at 760–900 | card beside list | covers the conversation; actions below the fold | fix: cap height, actions pinned |
| A14 | Fleet meter under search | "4/12 sessions · 8 hidden" | meter counts the whole fleet while the list is filtered | fix: say "N hidden" when filtered |
| A15 | Subagent wording | `◐` waiting | filed under DONE but page says Waiting | fix: one word per state |
| A16 | Keys sheet | full grouped help | ten keys; missing `a` mark read, `]` next request, answer and skill keys | fix with A2, A4 |
| A17 | New session | one path | same repo twice (`/tmp` and `/private/tmp`) | fix (web-015) |

## B. Missing functions (add: maintainer picks by group)

| Group | Function | Dashboard | Web today |
|---|---|---|---|
| Manage | Rename | `R` | missing |
| Manage | Move to group | `g` | missing (only at creation) |
| Manage | Restart choices: resume, new conversation | `r` | Resume only, for stopped sessions |
| Manage | Fork; fork and compact | `f`, `F` | missing |
| Manage | Delete (forget) a session | `d` | missing |
| Manage | Undo last backlog, archive, restore, read, group move | `z` | missing |
| Manage | New session: worktree branch, extra repos | `Ctrl+T`, `Ctrl+R` | missing |
| Find | Action palette | `:` | `⌘K` finds sessions only |
| Find | Filters by lifecycle, status, group | palette | text search only |
| Find | Next request | `]` | missing |
| Find | Group the list by repo | `v` | missing |
| Views | Workflow board | `S` | missing |
| Views | Usage: cost, tokens, limits by period | `u` | quota chip and limits sheet only |
| Views | Live details: tmux, heartbeat age, read state, placement reason | `i` | missing |
| Tree | Subagents as rows under their parent, folded | `←/→` | three taps through the summary |
| Tree | Model tag on list rows | yes | missing |

## C. Stays dashboard-only (out)

Pins, follow view, pane resize, open in Pi, return keys, quit; theme picker (the web follows the device); Skills and MCP pickers and skill pool path; worktree finish and discard; arbitrary directory entry and favourites; row reordering; server start, stop and address; rename a group globally; sync Pi name.

## D. Web has, dashboard lacks

Stop the running turn; change model and effort; context meter; Compact and Reload as named actions; reading a subagent's conversation without attaching; message times, folded notes, optimistic bubbles; Web Push.

## How others place the model control

- Codex app: one "model and reasoning" control beneath the composer; effort as a slider or dots inside it.
- Claude Code desktop: a row of quiet controls under the prompt box; users ask for model and effort to be separable.
- T3 Code: merged model and effort into one control because two adjacent targets read as one label; an effort column docks beside the model list; earlier removed chips "most people set once and never touch" from the composer row.
Common ground: one control, text-like, not two bordered buttons.
