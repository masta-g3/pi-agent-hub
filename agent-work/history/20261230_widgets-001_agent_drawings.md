# Agent drawings

**Feature:** widgets-001 → Agent drawings
**Session:** 01a2c7d6-315c-739a-a7a8-98674ac270a0
**Worktree:** `/Users/manager/.local/share/agent-worktrees/widgets-001-bedc9e40717a/hub`, branch `widgets-001` (record: `/Users/manager/.local/share/agent-worktrees/widgets-001-bedc9e40717a/worktree.json`)
**Start branch:** main (`acb4124`; fast-forwarded to `172d838` before the build)
**PR target:** main (confirmed by the user; the worktree record still says `integrate/10wh`, which its helper cannot change. This line is authoritative.)

## What changed

- `show_widget({ title, widget_code })`, for main agents that Hub manages, shows HTML or SVG inline in the web conversation with a full-screen view. Pi shows the title and a link; the dashboard shows `drawing <title>` with the link when opened.
- The markup stays in the call's own arguments and leaves the bridge only through the `widget` read. The web serves it at `GET /api/sessions/:id/widget` as a sandboxed document that only an iframe may load; every other route refuses an iframe. `EXTENSION_PROTOCOL` is 7.
- The page keeps one frame per call through polls, folds, live text and the end of a turn. `#/s/<session>/w/<call>` opens a drawing full screen.
- No dependency, setting or stored file was added. The bundled font was rebuilt as `v2` for one icon.

**Left out:** outside libraries, clicks sent to the agent, drawing while the agent writes, drawings by subagents, pictures in the terminal, versions or a gallery. Full screen starts the drawing afresh.

Current design: **Drawings** in `docs/STRUCTURE.md`. Mockup: `agent-work/decks/widgets-001-mockup.html`.

## Acceptance Criteria

- [x] A drawing made with `show_widget` shows inline in the web conversation with its title, on desktop and at phone width, in light and dark, and stays visible while the "Worked" line is closed.
- [x] Sliders and other scripts inside it work, and live updates to the conversation do not reload it.
- [x] The frame fits the drawing's height up to a limit, then scrolls; the full-screen key shows it alone, and closing returns to the conversation.
- [x] In Chromium, Firefox and WebKit, a drawing cannot read Hub's page or storage, get an answer from Hub or change anything there, open a window, or move the page or its own frame to another site. Web requests, images and forms to outside addresses are blocked, and WebRTC is absent from the drawing's own page.
- [x] The drawing's own address refuses to open directly in a tab.
- [x] In Pi, the call shows the title and a link to that drawing full screen: the Tailscale address when published, else the local one; the plain address where links are not supported; `Run pi-hub web to see it` when no web app runs. No raw HTML shows.
- [x] Hub's dashboard conversation shows the call as `drawing  <title>` and offers the same link when opened.
- [x] Markup over 64 KB is refused with a message the agent can act on; a drawing that cannot load says why and offers Retry.
- [x] The agent is told, in a few lines, to fill the width it gets, work at 260 px, use Hub's colors, aim for under about 500 px of height, and put the main point in its reply.
- [x] A `show_widget` call from the two Pi extensions that share this format shows in the same way.
- [x] Existing conversations, tool calls and pictures behave as before.

## Risks and decisions

- *Isolation.* Tested with throwaway pages in Chromium 145, Firefox 146 and WebKit 26.6. The policy held for the page, storage, fetch, images, forms, popups and navigation. Two gaps:
  - Opened directly, a drawing could leave for another site. The `Sec-Fetch-Dest` check must close this.
  - WebRTC is not covered by the policy, and no browser knew the `webrtc` directive: packets left in Chromium and WebKit. Hub's head script removes `RTCPeerConnection` and `webkitRTCPeerConnection` before the markup runs, which stopped it on the drawing's own page. A nested `srcdoc` frame (and in Chromium a `javascript:` one) gets them back. The user accepted this. Do not add filters for it, and never describe a drawing as unable to reach the internet.
  - Chrome and WebKit can open an empty connection to an outside address (for a navigation the policy then refuses, or a `preconnect` link). No request or data follows, but it shows the IP address, and a made-up host name can carry text through DNS. It has the same effect as the accepted WebRTC limit and was reported to the user as part of it.
  - A drawing can still use CPU or imitate a control, so its border and title always show.
- *Links in tmux.* tmux removes links unless the terminal is set to pass them on. `getCapabilities().hyperlinks` is Pi's own check; without it the plain address shows. A long address can wrap and then not be clickable.
- *Font.* The full-screen icon was not in the bundled font, so `webIcons.full` was added and the four font files were rebuilt with `scripts/build-web-fonts.sh` and renamed `v2`, as `docs/DEVELOPMENT.md` asks.
- *Width.* The frame's own padding leaves a drawing about 640 px on a desktop, 330 px on a phone and 260 px at 320, so the tool names those numbers instead of 290.
- *Frame reloads.* Moving an iframe in the page reloads it. The checks count document requests.

## Checked

- Review: Pi repeats a call's arguments in its own error for a malformed call, so a refused drawing showed its markup in Pi and in the opened call. `drawingError()` removes them. The checks below ran again after this fix.
- `npm test` 2951 pass; `npm run package:check` passes; `npm run test:web` 774 pass, with isolation in Chrome, Firefox 146.0.1 and WebKit 26.0 (and 26.6 in an earlier run). `main` had not moved from `172d838`.
- By hand, in a separate test Hub with a real Claude Haiku session in tmux: it chose the tool from a plain request, used Hub's colors, and the slider kept its value through polls. The link opened the drawing full screen. Pi showed the title and the plain address; the dashboard showed `drawing <title>` and the link when opened.
- The try showed dark text on the green fill, so the tool now says `--success`, `--warning` and `--error` are for text and lines.
- Screenshots at 1280, 390 and 320, light and dark, against the mockup.
- Not tried by hand: a real iPhone, links over SSH, WSL, the published Tailscale address and Pi without a web app (both covered by tests), and a drawing made by one of the other two extensions (its call format is covered by tests).

## Follow-up: the session preview

The user tested and found no drawings in the preview: it reads only the last words, not the transcript. The bridge state now names the newest three drawings of the current turn, and every preview (phone, beside the list, beside the board) draws them after your message. `EXTENSION_PROTOCOL` is 8, so open sessions need `/reload`. The checks also showed a drawing below the screen could stay 48 px high until scrolled to, because it measured itself before it had a width; it now waits for one.

## Reflection Outcomes

- Done: `AGENTS.md` (one drawing rule, approved by the user; the picture rule now says picture data), `docs/STRUCTURE.md` (Drawings), `docs/WEB.md`, `docs/FEATURES.md`, `docs/CONFIG.md` (no widget API line, link help), `docs/DEVELOPMENT.md` (font version, Firefox and WebKit checks), `CHANGELOG.md`.
- No action: `CONTEXT.md`. The feature does not change the project's purpose, scope or terms.
