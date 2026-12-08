# 01 — Reference products: the quality bar

Angle: how the best commercial agent apps look and behave today (2026-12-07), and the biggest gaps between them and the Hub web app.

Method: read official docs and changelogs (URLs at the end), then this app's screenshots in `shots/`. I took no new screenshots and did not use the live app. The docs describe behaviour well but say little about pixels. **[unverified]** marks every visual claim (type, colour, motion, density) that no source states.

## Source landscape (facts that change the comparison)

- **The Claude Code desktop app is the Code tab in the Claude desktop app.** The Code tab, claude.ai/code, and the Claude mobile app list the same sessions (cloud sessions, plus local sessions connected through Remote Control). [cc-desktop], [cc-web], [cc-mobile]
- **The OpenAI Codex app is now the Codex mode of the ChatGPT desktop app.** The modes are Chat, Work and Codex (`⌃1/2/3`). The Codex docs at developers.openai.com/codex now redirect to learn.chatgpt.com. Codex Cloud is "Work in > Cloud". The changelog still ships a "Codex app" line (latest entry 26.1103, 2026-11-05). [lc-use], [cx-cloud], [cx-changelog]
- **cursor.com/docs now serves "Grok Build — Agents Window" docs.** The product and its features are clearly Cursor's Agents Window (VS Code base, BugBot, checkpoints). I treat it as the Cursor reference. Who owns the brand now: **[unverified]**. [gb-llms]
- **Conductor is now "Conductor from Meta".** It runs Claude Code, Codex, Cursor, OpenCode and others in parallel workspaces. [cond-intro]

---

## 1. Claude Code (claude.ai/code web, desktop Code tab, mobile)

**Session list.** A sidebar lists sessions. You can group and sort them through an icon that shows when you hover a heading. Archived sessions sit on their own **Archived** tab (`claude.ai/code/sessions`). Rows have a hover `⋯` menu (Archive, Delete). A Remote Control session shows "a computer icon with a green status dot when online". You rename a session by clicking its title. The docs do not describe what one row shows; the row anatomy (time, branch, diff counts) is **[unverified]**. [cc-desktop §Organize], [cc-web §Archive], [cc-rc]
- The desktop app sends an OS notification when a session finishes and you are not viewing it. The phone gets a push notification when a session "finishes or needs a decision". [cc-desktop §notified], [cc-mobile]
- **Projects** (coordinator) has an **Overview** pane that groups threads by state: *Ready for review · Waiting on you · Working · Landing · Idle · Resolved*. While the pane is closed, its button shows a dot when a thread waits on you. This is Anthropic's own "who needs me" list. [cc-projects §Overview]

**Conversation view.** There are three view modes, cycled with `Ctrl+O`: **Normal** (tool calls collapsed into summaries, full text replies), **Thinking** (adds the thinking), **Verbose** (every tool call and read). The Thinking mode appears only when the session has thinking. [cc-desktop §view modes]
- Diffs are not shown inline. A **Changes** card in the session details panel shows `+12 −1`; a click opens a file-by-file diff view. Hover a line, click `+`, add a comment, and `⌘Enter` sends all comments as one message. The "Compare against" control picks another base branch. [cc-desktop §diff], [cc-web §Review]
- Cards in the transcript: Code review (grouped by file, with "Walk through in changes" and "Apply fixes"), Suggested task ("Start session", "Start all", "Do it here"), plugin suggestion, a cross-session message (a card titled with the sending session, with a back link). [cc-desktop §Review your code, §Suggested, §Work across sessions]
- Files: click a path in the chat to open it. Right-click a path for Attach as context, Open in, Reveal, and Copy path (absolute, relative or name). [cc-desktop §Open files]

**Composer.** The row under the prompt box holds Environment, Project folder (or repos plus branch), **Worktree** toggle, **Permission mode**, **Model**, and a usage ring. The `+` button holds attachments, skills, connectors, plugins and Add folder. You can drag and drop files. `@` mentions files and `/` lists commands and skills. [cc-desktop §Start a session, §prompt box]
- While Claude runs: the **stop** button interrupts, and Enter sends a correction "without stopping the running action" (steer). The message queues until Claude reads it. On the web a queued message shows an **✕** that takes it back into the box for editing. [cc-desktop §prompt box], [cc-web §Take back a queued message]
- **Suggested next prompt**: grey ghost text in the empty box. `Tab` or `→` accepts it, and Enter before accepting does not send it. [cc-desktop §suggested prompt]
- **Side chat** (`⌘;` or `/btw`): ask about the session without adding to its history. [cc-desktop §side question]

**Approvals and questions.** Manual mode shows a diff with approve and decline per change. Actions that cross sessions (archive another session, open one in split view) show an **approval card**. A request that arrives while you are away waits until you return. [cc-desktop-qs], [cc-desktop §Work across sessions, §Handle requests]. How the question card (AskUserQuestion) looks on the web is **[unverified]**.

**Multi-agent.** Split view (`⌥`-click a session), a session in its own window (`⌘`-click), a Background tasks pane (subagents, shells, workflows; click to see output or stop), and Claude can read and message other sessions. The panes are chat, diff, browser, terminal, file, plan, tasks and subagent; you can drag, minimise and pop them out. [cc-desktop §Arrange, §parallel, §background tasks]

**Session details panel ("session rail").** Cards beside the chat: Environment, Changes (with PR and CI status, Auto-fix, Merge when ready), what is running, and **Context %**. You can open the Context card for a breakdown by category. [cc-desktop §See session details, §Check usage]

**Mobile.** Start, monitor, answer and steer sessions. The model and permission mode sit under `+` → Permission row. Photo attachments reach a local session. [cc-mobile], [cc-permission-modes]

**Keyboard.** `⌘/` lists all shortcuts. `⌘N` new; `Ctrl+Tab` and `⌘⇧]`/`[` switch sessions; `Esc` stops; `⌘⇧D` diff; `⌘⇧M` mode menu; `⌘⇧I` model menu; `⌘⇧E` effort menu; `1`–`9` pick a menu item; `Ctrl+O` view mode. [cc-desktop §Keyboard shortcuts]

**Left out on purpose.** Claude Code has no single cross-session "needs you" queue outside Projects; the sidebar is a session list, not an inbox. The web has no terminal, and `/resume` and pickers work as arguments only. You cannot choose Bypass permissions from mobile. [cc-web §Manage context], [cc-mobile §Limitations]

**Look.** Anthropic's warm neutral palette, serif-accent branding and generous whitespace: **[unverified]**. The docs give no tokens.

## 2. Codex (ChatGPT desktop app, Codex mode; web; iOS)

**Task list.** The sidebar holds Projects (you can pin them and collapse the section) and chats (you can pin, rename, archive, and archive a whole project at once). It has date sections. iOS added a **Priority view** that "brings running tasks, unread updates, and tasks awaiting your response to the top". It also has a **Needs input** status, "consistent task terminology" and clearer delegated task titles. [cx-projects], [cx-changelog iOS 1.2026.237, .181]
- **Activity view** (the bell, `⌘⌥U`) lists chats that are *unread, running, or waiting for your response*, with filters and **Mark all as read**. [cx-notifications]
- **Pets**: an optional floating status companion over other apps. Statuses are Running · Needs input · Ready · Blocked, prioritised needs input > blocked > ready > running. [cx-pets]
- Keys for triage: **`⌘⌥A` next chat needing attention**, `⇧Esc` clear all unread, `⌘⇧U` mark unread, `⌘1–9` go to a chat, `⌘⌥1–6` recent chats. [cx-commands]
- Notifications are three-way (never, in background, always), with separate toggles for permission and question alerts. [cx-notifications]

**Conversation view.** Reasoning summaries can be Auto, Concise, Detailed or None. Changelog items: "Keep tool calls grouped across hidden reasoning", "Collapse turn details by default in the full-screen transcript". Those items are from the CLI; that the app does the same is **[unverified]**. When you steer, the app "keeps the interrupted reply above your message and shows the revised reply below it". A review finding jumps to its line in the diff. [cx-changelog 26.1023, CLI 0.174.0]
- The review pane has collapse-all and expand-all diffs, a file tree, Mark as viewed, and a Stack of related PRs. Subagent diff stats show in the composer. [cx-review], [cx-changelog]
- Thread side panel: Git summary and Sources. [cx-changelog]

**Composer.** It has three distinct buttons: **Send, Queue, Steer**. They are dimmed when unavailable (26.1103). A setting picks Queue or Steer as the default follow-up, and iOS now steers by default. Long queued prompts show a compact preview that expands on tap. A notice says when a steer will run after compaction. [cx-changelog]
- **Composer predictions**: `Tab` accepts a suggested next message as an editable draft and never sends it. [cx-predictions]
- `/goal` adds a **goal progress row above the composer** with pause, resume, edit and clear. [cx-long-running]
- It has a compact composer gauge for reasoning effort, a model picker (`⌃⇧M`), recent models (`⌃⌘M`), `@` context, `$` skills, and `↑` to restore the previous prompt. [cx-changelog], [cx-commands], [cx-pets]

**Approvals.** Enter approves and Esc declines when an approval is open. Approvals can run in parallel. MCP approvals offer "this chat" or "across chats" and "Don't ask again". The approval picker was redesigned "with clearer permission choices". Approvals recover after a reconnect. Optional **auto-review**: a separate reviewer judges eligible requests. [cx-commands], [cx-changelog], [lc-use]

**Multi-agent.** Each chat has its own goal and context; worktrees give parallel chats separate checkouts. iOS lets you tap a subagent's name in the activity to open its conversation, and "Open Subagents from the task menu" shows each one's model and effort. [cx-long-running], [cx-changelog]

**Mobile (iOS).** Shows tasks across Cloud and connected computers, approves commands, reviews diffs, and starts tasks. Drafts, attachments and annotations survive a restart. Read status syncs across devices. A reconnect error shows one Retry control. [cx-mobile], [cx-changelog iOS 1.2026.300]

**Loading.** "Branded loading shimmer" at start. Saved task names and recent messages stay visible while it reconnects. Loaded activity stays visible when loading older work times out, with Retry. A loading indicator shows while saved messages refresh. [cx-changelog]

**Left out on purpose.** "ChatGPT Work" mode *hides* Git and shell detail and prefers non-technical language. Codex mode shows it. The split is explicit. [lc-use §Compare]

## 3. Cursor-lineage Agents Window (docs now "Grok Build")

- An agent-first window beside the editor: multi-workspace, a diffs view with commit and PR, parallel cloud agents you can follow "from your phone, the web, Slack, GitHub, and Linear", and local↔cloud handoff. [gb-aw]
- **Queue vs steer as the default verb**: Enter **queues** and `⌘Enter` forces a send that steers "at the agent's next tool call". [gb-overview §Queued messages], [gb-keys]
- **Questions do not block**: "While waiting for your response, the agent continues reading files, making edits, or running commands." [gb-overview §Ask questions]
- **Checkpoints** in the chat timeline: preview the files at that point and restore. [gb-overview]
- Keys: `⌘[`/`⌘]` previous and next chat, `Shift+Tab` rotates modes, `⌘.` mode menu, `⌘/` cycles models, `Tab` cycles to the next message. [gb-keys]

## 4. Conductor (Meta)

- **The workspace is the unit of delegation; the PR is the unit of integration.** Rows live in a sidebar with project sections. Sections show 10 workspaces, then "Show more". You can filter by several projects. [cond-workflow], [cond-changelog 2026-11/12]
- **Different icons for different asks**: they fixed "plan ready, a question or a permission request all showing the same blinking icon. Each shows its own icon again in the sidebar, on Home and in workspace tabs." [cond-changelog]
- **Restraint**: "+/- line counts on sidebar workspace rows are now off by default" ("going for a cleaner look"). They removed the floating **Next unread** button but kept its shortcut and palette entry. PR status colours match across sidebar, palette and chat. [cond-changelog]
- Hover cards on sidebar rows. With Reduce Motion on, popups and the sidebar do not animate. The context panel shows a dash for loading values. [cond-changelog]
- Diff Viewer (`⌘⇧D`): inline comments become **composer attachments** sent to the agent. A queued message can be copied or deleted, not edited or reordered. Phone pairing gives remote control. [cond-workflow], [cond-changelog]

## 5. Patterns all references share (the bar)

1. **The list is an inbox with few states**: Needs input / Blocked / Ready (unread) / Running / Idle, each with its own glyph, and a one-key "next that needs me" (Codex `⌘⌥A`, Conductor next unread, Claude Projects "Waiting on you").
2. **The transcript folds by default**: tool calls become one-line summaries; thinking and verbose output are opt-in; diffs open in a review surface, not inline.
3. **The composer carries the controls** in one row: model, effort, mode or permission, attachments `+`, and `@`/`/`/`$` mentions.
4. **Queue and steer are separate verbs**, with a removable queued-message chip.
5. **Approval keys are Enter and Esc**, with scoped options (once, this chat, always).
6. **Resilient loading**: show cached names and messages while reconnecting, one Retry, drafts survive.
7. **Restraint is a stated design goal** (Conductor's diff counts off by default; Codex Work hides Git; Claude hides the Thinking mode until thinking exists).

---

## 6. Gaps: Hub web vs the bar (ranked by user impact)

1. **The list row is dense with codes, not states.** `RDY`, `PL✓`, `EX`, `⧉2`, `⎇`, `⊛`, a model tag and an age all share one line (`desk-list.png`, `phone-list.png`). References show a title, one state glyph and one short line. Conductor even turned diff counts off for this reason. Hub's tier headings (NEEDS YOU) already do the inbox job; the row then repeats state as a code.
2. **An inline questionnaire takes over the list.** The Logistics card expands to about 600 px with three option keycaps, "See previews", "Type an answer" and "Add a note" (`desk-list.png`, `phone-list.png` ≈ 60% of the phone screen). References keep the list compact and answer inside the conversation or a focused approval sheet (Codex mobile approvals, Claude Projects thread). Hub's inline answering is a strength (see Keep), but its unfolded size hides the rest of the queue.
3. **Tool activity has no inline transcript form.** Hub folds notes into *N notes ›* and shows one live activity line (`desk-running.png`). The tool calls themselves live under the summary's LOG. All references show tool calls *in place* as collapsible one-line summaries, with a Verbose toggle (Claude `Ctrl+O`). Hub cannot answer "what did it just run?" in the chat stream.
4. **No diff or changes surface.** References put `+N −M` on a Changes card that opens a file diff with inline comments (Claude, Codex, Conductor, Cursor). Hub shows paths as text (`desk-chat.png` EVIDENCE). This may be out of scope (Hub stays small; Pi owns the work), but it is the largest functional gap against the bar.
5. **The composer has no controls row.** Hub's dock is chips (`Mark read`, `refresh name`) plus a box plus Send/Stop (`desk-chat.png`, `phone-chat.png`). Model sits in the readout; mode, effort, attachments and `@` do not sit at the box. All references put model, mode and `+` on the row under the box. Hub's `Steer now, or Queue for later` placeholder with Steer/Queue buttons does match Codex's three verbs (`desk-running.png`).
6. **Action chips look like the primary control.** `Mark read` and `refresh name` are full keycaps the same weight as Send (`desk-chat.png`). `refresh name` is a shortcut chip that reads as a peer of Send. References keep one primary button and push others into `⋯` or the palette.
7. **Typography carries too many voices.** Bold sans titles, mono codes (`opus5.5 high`, `CTX ▮▮▮▯ 48%`), letter-spaced caps labels (RECOMMENDS, EVIDENCE, WHERE, NEEDS YOU), accent links (LOG ›, DETAILS ›, See previews ›) and warning-coloured prose all sit on one screen (`desk-chat.png`). References appear to use one sans, mono only in code, and few caps labels **[unverified: visual]**.
8. **Warning colour floods the list.** Every NEEDS YOU row has an amber stripe *and* an amber first status line (`desk-list.png`). With six requests, amber is the base colour, not a signal. Codex and Conductor give each kind of ask its own icon rather than more colour.
9. **The empty pane is plain.** On desktop with no selection, the right 70% says "Choose a session from the list. Press ? for help." (`desk-list.png`). References use the empty main pane for a new-task composer (Claude, Codex) or an overview (Claude Projects Overview). Hub could show the next request, or the fleet's state.
10. **The New session dialog is a plain radio list.** It shows a radio, a repo name and a full path per row, a Group field, and Close and Start (`desk-new.png`). References start a session from the composer itself, with repo, branch, worktree and model as chips on the row below, and the first prompt typed right away.
11. **The palette mixes enabled and explained-disabled rows** at equal weight ("Next skill — no workflow step to continue", "Rename… — linked ticket owns the session name") (`desk-palette.png`). Codex and Claude menus hide what does not apply **[unverified: exact behaviour]**; Hub's reasons are honest but crowd the list.
12. **Loading, reconnect and offline states are thin.** Hub shows **Reconnecting** and disables sending after 10 s (docs/WEB.md:47). Codex keeps cached names and recent messages visible, shows one Retry control, and survives restarts with drafts and attachments. Hub drafts survive reload (WEB.md:46), which is good; no shimmer or skeleton was seen in the shots **[unverified: live]**.

## 7. What Hub does that the references do not

- **A true cross-agent inbox with tiers** (NEEDS YOU / HEALTH / NEW / ACTIVE / QUIET) and a fleet meter. Only Claude Projects' Overview comes close, and only inside one project.
- **Answer from the list without opening the session**: options with a **Recommended** badge, a typed catch-all, and per-question notes (`desk-list.png`). No reference lets you answer a question from the sidebar.
- **Structured handoffs**: a Ready card with summary, RECOMMENDS, **Use as reply** and EVIDENCE (`desk-chat.png`). References show free text.
- **Workflow position as a first-class signal**: step nodes, a mode short, a task meter, and a read-only workflow board with lanes (`desk-board.png`). Claude Projects groups by state, not by workflow step.
- **Supervises agents from several vendors** (Claude, GPT models in Usage) through one runtime. Only Conductor is multi-vendor.
- **Usage across providers** with limits, pace and cost per model and project (`desk-usage.png`). References show their own plan only.
- **Exact delivery receipts** (Submitting → Accepted / Rejected / Delivery unknown, never sent twice) and identity-checked writes (WEB.md:44). References do not describe this level of guarantee.
- **Keyboard parity with a terminal dashboard** (`]` next request, `j`/`k`, `⌘K`, `:`), and key hints shown only on a fine pointer.
- **Local-first, no cloud**: tmux and Pi on your machine, published over Tailscale.

## 8. Opportunities (directions only)

| # | Direction | Size | Decision needed |
|---|---|---|---|
| 1 | Row diet: title + one state glyph per kind of ask + one line; move codes (model, mode short, ⧉N) to hover or summary | M | Which signals may leave the row (STRUCTURE.md fixes current row anatomy) |
| 2 | Questionnaire in list: collapse to question + options; notes and previews move to the chat or a sheet | S–M | Keep list-answering, cap its height? |
| 3 | Inline tool-call lines in the transcript, folded, with a Verbose toggle | M | Bridge already sends tool names only; is per-call data allowed in chat? |
| 4 | Composer controls row (model, mode/effort, `/` skills, attach) under the box; demote Mark read and shortcut chips | M | Move model out of the readout? |
| 5 | Empty desktop pane becomes "next request" or the fleet overview | S | — |
| 6 | Typography pass: one sans, mono only for code and numbers, fewer caps labels | M | Conflicts with the "Panel and readout" look; maintainer call |
| 7 | Colour budget: amber for the stripe or the glyph, not the prose | S | — |
| 8 | Reconnect: keep cached list and messages visible, a single Retry, a skeleton on first load | S–M | — |
| 9 | Changes card (`+N −M`, file list, read-only diff) | L | Scope: Hub has avoided Git UI |
| 10 | New session from a composer with repo and group chips | M | — |

## 9. Open questions

1. Is a read-only changes/diff view in scope, or does it break "Hub stays small"?
2. Should the "Panel and readout" look (keycaps, LCD readout, cell meters) stay as the identity, with only density changes, or is a quieter, reference-style look wanted?
3. May the transcript show per-tool-call lines (names and short args only, as the heartbeat already carries)?
4. Should list answering stay full (notes, previews) or become a compact quick answer with the full form in chat?

## Sources

- [cc-desktop] https://code.claude.com/docs/en/desktop
- [cc-desktop-qs] https://code.claude.com/docs/en/desktop-quickstart
- [cc-web] https://code.claude.com/docs/en/claude-code-on-the-web
- [cc-web-qs] https://code.claude.com/docs/en/web-quickstart
- [cc-projects] https://code.claude.com/docs/en/claude-projects
- [cc-mobile] https://code.claude.com/docs/en/mobile
- [cc-rc] https://code.claude.com/docs/en/remote-control
- [cc-permission-modes] https://code.claude.com/docs/en/permission-modes
- [lc-use] https://learn.chatgpt.com/docs/use-chatgpt
- [cx-projects] https://developers.openai.com/codex/projects (→ learn.chatgpt.com/docs/projects)
- [cx-notifications] https://developers.openai.com/codex/notifications
- [cx-pets] https://developers.openai.com/codex/pets
- [cx-commands] https://developers.openai.com/codex/reference/commands
- [cx-long-running] https://developers.openai.com/codex/long-running-work
- [cx-predictions] https://developers.openai.com/codex/features/composer-predictions
- [cx-review] https://developers.openai.com/codex/app/review
- [cx-mobile] https://developers.openai.com/codex/mobile
- [cx-cloud] https://developers.openai.com/codex/cloud
- [cx-changelog] https://developers.openai.com/codex/changelog (Codex app 26.1023, 26.1103; ChatGPT for iOS 1.2026.146–.300; Codex CLI 0.174.0)
- [gb-llms] https://cursor.com/docs/llms.txt
- [gb-aw] https://docs.grok.com/build/agents-window/agent/agents-window
- [gb-overview] https://docs.grok.com/build/agents-window/agent/overview
- [gb-keys] https://docs.grok.com/build/agents-window/reference/keyboard-shortcuts
- [cond-intro] https://www.conductor.build/docs
- [cond-workflow] https://www.conductor.build/docs/concepts/workflow
- [cond-parallel] https://www.conductor.build/docs/concepts/parallel-agents
- [cond-changelog] https://www.conductor.build/changelog (0.104.0, 2026-12-04, and November 2026 entries)

Not verified: any screenshot-level look of the references (I fetched no product screenshots, and the docs pages mostly show illustrations described in text); Linear's agent inbox (not researched); claude.ai/code row anatomy; exact palette behaviour in Codex and Claude.
