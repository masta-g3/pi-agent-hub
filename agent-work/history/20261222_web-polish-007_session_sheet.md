# Session sheet · web-polish-007

A preview and its conversation share a centred 720px reading column, with a two-row header and a raised sheet from 900px. Removed the fixed summary column. The conversation title, readings and `i` open the summary under the header from 760px and as a sheet on smaller screens. Previews keep Details and Conversation together. Updated the transcript, running line, study fixture, `docs/WEB.md` and `docs/STRUCTURE.md`.

Live following and resize restoration use the visible area below the header and open summary. Browser checks cover tall and short notes, Back, closing the summary while pinned, enlarged text, drafts and keyboard focus during live updates.

After merging the Inbox rows from `web-polish-integration`, compared Inbox, running conversation, ready preview and sparse summary with the Recommended pictures at 390 and 1440 in Latte and Mocha. The phone Answer target retains its 44px height. The open summary uses an upward chevron. Question, handoff, phone Next and reply controls belong to `web-polish-009`; `web-polish-010` owns the theme-token cleanup.

Verification on the merged result: `npm test` (2,287 passed), `npm run test:web` (333 passed) and `git diff --check`. No new follow-up tickets.
