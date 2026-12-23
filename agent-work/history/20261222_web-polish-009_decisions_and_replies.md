# Decisions and replies

**Feature:** web-polish-009 · Web polish, groups D and E

- Questions show the topic, position and answered count once. Options use full-width targets and dividers. On phones, Next question stays at the bottom beside Reply instead; Next request belongs to the header. Handoff previews put evidence above the actions on one soft surface.
- The reply box keeps tools under the text and delivery controls at the right. Skill suggestions align to the box, keyboard focus differs from the picked step, and the built-in light palette separates paper, page, band and plate.
- The header keeps its divider while typing. The header and answer bar track their heights as text wraps so neither hides the focused control. Previews retain the shared model picker from `c002b5b` with the same measured fitting as conversations.
- Updated `docs/WEB.md` and `docs/STRUCTURE.md`. Browser checks cover focus, drafts, image safety, request navigation, contrast and responsive layout. No follow-up ticket needed.

## Verification

After merging `web-polish-integration`, `npm test` passed 2,287 tests and `npm run test:web` passed 338 checks. Checked the preview header and both controls at 360, 390, 820 and 1440. Compared Question, Ready and Run with the approved Latte and Mocha pictures at 390 and 1440. Ready includes the approved model name; supporting text uses `--muted`. Also inspected both built-in palettes and enlarged text.
