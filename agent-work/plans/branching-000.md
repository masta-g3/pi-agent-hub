# Conversation branching

Change an earlier prompt and try another direction in a separate Hub session. The original remains available. On the web, [branching-006](../history/20261229_branching-006_edit_in_place.md) also continues in the same session; the rest of this page describes the separate session. Both sessions use the current project files. This does not rewind files or create a Git branch.

```text
Original:  Compare storage options → Use SQLite → Add migrations
                               └──→ Use DuckDB                (new session)
```

## Tickets

| Ticket | Outcome | Depends on |
| --- | --- | --- |
| [branching-001](../history/20261222_branching-001_historical_forks.md) | Historical fork engine, replacement delivery and source reference | — |
| [branching-002](../history/20261223_branching-002_web_prompt_editing.md) | Web prompt picker, pencil and reply-box editing | 001 |
| [branching-003](../history/20261223_branching-003_terminal_prompt_editing.md) | Terminal prompt picker and editing | 001 |
| [branching-004](../history/20261223_branching-004_fork_navigation.md) | Navigate between the original and forks on both surfaces | 002, 003 |
| [branching-006](../history/20261229_branching-006_edit_in_place.md) | Edit in place on the web, message versions and agent-named forks | 004 |

Prove the engine first. Plan each later ticket against its verified behavior. Both surfaces offer the same outcome with controls native to each.

## One action, two surfaces

Both palettes: **Fork from message…** → choose a user prompt → edit → **Send in new session**. Keep whole-conversation Fork and Fork and compact unchanged. Don't create anything until submission. Preserve ordinary drafts, answers and source scroll position. Show excluded history and shared files before sending. If the source is working, warn that both sessions can edit the same files. Allow submission without stopping the original. Use the source group and the normal collision-safe `Fork · <source title>` rather than prompt text in the sidebar.

```text
Web · selected prompt                   Terminal · : Fork from message…
────── Copied up to here ──────         Find: storage
             Use SQLite   [Edit]        Earlier prompts
  …later turns stay readable…           14:20  Compare storage options
                                        14:25  Use SQLite
Replacing “Use SQLite”   Cancel         ↑↓ Choose   Enter Edit   Esc Cancel
Use DuckDB
Later messages left out. Files shared.
               [Send in new session]
```

- **Web:** one contextual pencil, reachable by touch, pointer and keyboard. Start on the latest prompt; follow deliberate selection or `J`/`K`. Keep the explanation, source excerpt and action visible with the phone keyboard open. Reuse Jump to turn and the composer, not a second inline editor. Indicate what replaces the original even when the boundary scrolls away. Never send an ordinary reply, Steer or Queue from edit mode.
- **Terminal:** use a searchable picker in the existing command/dialog flow, chronological with the recent prompts visible. Preserve multiline text. Leave `c` read-only and `f`/`F` unchanged. Don't add global shortcuts or a second selection mode.
- **Result:** on success web opens the new conversation only if still on the source; terminal selects the new row without attaching. Don't steal focus after navigation. If Hub cannot verify the fork starts unlinked, create nothing. After saving, keep the fork even if launch fails. Keep the draft on failure. Show **Not sent** or **Check this fork before resending** and point to the existing fork, not another create action. Never retry automatically.
- **Navigation:** show FROM and Go to original on forks. Offer Go to fork on the original; list multiple destinations by title, time and status. Web can link at the source prompt. Don't redirect to a replacement conversation. No carousel, sidebar regrouping or subagent hierarchy changes.

## Boundaries

Pi owns conversation history. Hub manages independent rows and exact references. No edits to stored messages, invented history, source-session replacement, implicit Git isolation, automatic archive, merge or second transcript store. The fork starts unlinked. If the original owns Ticket 42, earlier discussion of Ticket 42 stays in the copy but its active ticket, workflow and requests do not carry over. Do not compact as part of this action. Offer complete text prompts up to 64 KiB, including the first prompt and unchanged retries. Exclude images, shortened prompts, forms, slash commands and recognizable skill blocks. Send text literally.

## Decisions

- Web: Enter adds a line and Ctrl/⌘+Enter sends. Terminal: Enter sends and Ctrl+J adds a line, as its Reply does.
- A failed or uncertain edit is never sent again from the same attempt. Both surfaces find the existing fork by its submission ID.
- Links use the exact recorded edge only. Whole-session forks record no source, so they get none.
