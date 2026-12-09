# Web UI/UX research brief

## Goal

The maintainer wants the **web app** (`pi-hub web`, files in `web/`) raised to the UI and UX standard of commercial agent apps: Claude Code (web and desktop), the Claude desktop app, and the OpenAI Codex app. Modern, minimalist, and true to this app's ethos. The references are a quality bar, not something to copy. The terminal dashboard is out of scope.

This is a research round. Collect evidence and name opportunities. Do not design the final answer and do not change product code.

## The product

Read `CONTEXT.md` first. Hub supervises many long-lived coding agents from one list. The daily loop: see who needs you, answer or reply, move to the next request. The web app serves a phone, a tablet and a desktop browser. `docs/WEB.md` describes what the web does; the **Web page look** entry in `docs/STRUCTURE.md` describes its current look ("Panel and readout": keycap controls, one recessed LCD readout, meters as cells).

Current capability stays. The question is how it looks, reads and feels.

## Evidence you can use

- Code: `web/app.js` (3.7k lines), `web/app.css` (tokens in `:root`), `web/index.html`.
- Screenshots of the live app, 2x: `agent-work/web-ux-research/shots/` (`phone-*`, `tablet-*`, `desk-*`; list, chat, palette, usage, board, new session, running session, light and dark).
- Live app: `http://127.0.0.1:4747`. Playwright is at `/Users/manager/.pi/agent/npm/node_modules/playwright/index.mjs` (use `chromium.launch({ channel: "chrome" })`); `agent-work/web-ux-research/shoot.mjs` is a working example. Save new screenshots under `agent-work/web-ux-research/shots/<your-angle>-*.png`.

## Safety: the live app drives real agent sessions

- Read only. Never press Send, Stop, Answer, an answer option, Mark read, Archive, Restart, Fork, Compact, Start session, or any palette action that changes a session. Never type into a session and submit.
- Open sessions by URL (`/#/s/<id>`), not by clicking a row: a click counts as the user opening it.
- Opening the palette, the summary, Usage, Board, Help and the New session dialog (then Escape) is fine.
- Do not run `npm test`, `npm run test:web` or any build. Do not edit files outside `agent-work/web-ux-research/`.

## Report

Write one Markdown file at the path your task names, at most 200 lines:

1. **Verdict**: 3–5 sentences. Where the app stands against the bar on your angle.
2. **Findings**, ranked by impact on the user. Each: what, where (screenshot file or `file:line`), why it matters, what the reference products do instead (with source when you have one).
3. **Keep**: what is already good and specific to this app and must survive.
4. **Opportunities**: concrete directions, each with rough size (S/M/L) and any product decision it needs.
5. **Open questions** for the maintainer.

Plain, short sentences. No filler. Say what you could not verify.
