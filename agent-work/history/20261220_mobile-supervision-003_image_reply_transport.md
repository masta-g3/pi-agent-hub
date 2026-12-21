**Feature:** mobile-supervision-003 → Image delivery
**Branch:** mobile-supervision-003 → mobile-supervision-integration

A caption with 1–4 PNG/JPEG/WebP screenshots goes from the web reply route through the Pi interaction bridge as one Pi message. A slash command, unsupported model, old server, old bridge or bad image never sends the caption alone. Questionnaires stay text-only.

## Implemented
- `src/core/session-interaction.ts`: `IMAGE_REPLY_TYPE`, limits, `imageDimensions()` (walks the PNG chunks, JPEG segments and WebP RIFF chunks by their declared lengths; requires nonempty image data), `imageReplyError()`, bridge kind `send-images`, image frames start with `{"kind":"send-images",`, and the `imageInput` state flag.
- `src/extension/session-interaction.ts`: `imageInput` is true only for a writable bridge whose current `ctx.model.input` includes `image`, rechecked at dispatch. The bridge sends `[text, ...images]` literally (`expandPromptTemplates: false`). A frame past 256 KiB is admitted only with the image prefix, up to 6 MiB, with 2 frames in flight, and must parse as `send-images`. Data is collected in chunks. Receipts keep a SHA-256 digest.
- `src/web/server.ts`: the image type is accepted on `/reply` only. Bodies are at most 6 MiB, with a 30 s timeout (408 + `Connection: close`). Two uploads run at once, each holding its slot until the reply settles; a third gets 429. Requests carry fixed-text 400 reasons. A bridge without `imageInput` gets 409. `images` on ordinary JSON or other routes gets 400. `interaction.canSendImages` is projected only from `imageInput`.
- `src/app/session-interaction.ts`: `sendSessionMessage(target, text, delivery, images?)`.
- `docs/STRUCTURE.md`: the web entry states the contract.

## Interface for 004
- Detail: `interaction.canSendImages: true`, or absent.
- Send: `POST /api/sessions/:id/reply`, `Content-Type: application/vnd.pi-hub.image-reply+json`, same Origin. Body `{piSessionId, instanceId, text, delivery: send|steer|followUp, images: [{mimeType, data}]}`.
- Limits: 1–4 images; exact lowercase MIME; canonical base64; ≤1 MiB each, ≤4 MiB total, ≤16 MP; complete file; caption nonblank, ≤64 KiB UTF-8, no leading `/`.
- Answers: 200 accepted (all blocks dispatched to Pi, not provider receipt); 400 reason; 408; 409 stale, images unavailable or busy `send`; 413; 429; 504 unknown, do not retry.

## Verification
`npm run typecheck`; `npm test` 2253/2253, including `test/image-reply.test.ts`, which runs the real web route, production `sendSessionMessage` and a real bridge socket with synthetic images. code-critic ran three passes and all five findings were fixed. docs-critic's two clarity fixes were applied.

## Reflection
`docs/STRUCTURE.md` was updated. `docs/WEB.md` user wording is deferred to 004.
