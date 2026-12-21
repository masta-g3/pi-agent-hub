**Feature:** mobile-supervision-004 → Screenshot replies
**Branch:** mobile-supervision-004 → mobile-supervision-integration

The web composer attaches 1–4 screenshots or photos to an ordinary reply and sends them with a caption through 003's image reply route. Picking never uploads. Questionnaires and slash commands stay text-only.

## Implemented
- `src/core/image-header.ts`: browser-safe `IMAGE_REPLY_TYPE`, limits and `imageDimensions()` moved out of `session-interaction.ts` (re-exported there) and served to the page as `/image-header.js`.
- `web/screenshots.js`: sniff type, check header, refuse >25 MB files or >50 MP images, decode one at a time, turn photos upright, resize/re-encode to ≤1 MiB and ≤16 MP, make thumbnails.
- `web/app.js`: **Image** key (native picker; desktop paste/drop; a paste with text stays text), thumbnail strip with preview sheet and remove, gated only by `interaction.canSendImages`. Images live in page memory `state.shots` keyed by exact conversation and dropped on replacement; never in storage, service worker or the optimistic transcript. A 40 MiB tab budget: a pending image reserves max(file, 1 MiB), a removed pending one stays counted until its read ends, and a budget refusal is a failed tile. A pending, failed or unsupported image blocks the send, including the caption alone. Send/Steer/Queue post once under the image type. Rejected and unknown keep the images, with no retry. An accepted send drops only the sent IDs and clears the caption only if its draft revision is unchanged.
- `docs/WEB.md`, `docs/STRUCTURE.md`: user limits, lifetimes, privacy (metadata on unresized files; Accepted ≠ recorded) and maintainer contract.

## Verification
`npm test` 2253/2253; `npm run test:web` 286/286, none skipped, including 14 `screenshots:` checks at 390, 760, 1200 and 1440 widths. File choice uses Playwright's emulated chooser and synthetic paste/drop; a physical camera was not exercised. code-critic: four passes, final clean. docs-critic: two passes, all findings applied.
