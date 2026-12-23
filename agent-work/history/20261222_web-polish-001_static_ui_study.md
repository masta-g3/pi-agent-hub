# web-polish-001 · Static UI study

**Maintainer approved the full Recommended design:** A Navigation Rework, B Inbox Bolder, C Session Bolder, D Questions and handoffs Bolder, E Reply box Bolder, F Dialogs and search Rework. This includes the whiter `--paper`: 25% theme page and 75% white in sRGB in light themes, unchanged page in dark themes.

## Build handoff

Use the [decision page](../decks/web-polish-mockups.html) and [approved specification](../tickets/web-polish-001/findings.md#approved-specification). The other versions are comparisons. The study folder retains the isolated capture driver, mock layout and CSS, and measurements. No product code changed.

The approved mix pairs compact navigation and clearer request rows with a centred reading column, two-row header and a summary on demand. It separates question progression from session navigation, keeps shortcuts below the reply field and groups dialog actions. The findings give the computed sizes, spacing, colours, trade-offs and reproduction steps.

## Verification and reflection

- [x] Ranked the gaps and compared the real page against public design references.
- [x] Captured six matched scenes at 390 × 844 and 1440 × 900 in Latte and Mocha. All 96 full views and 66 isolated images reproduced byte-for-byte. Verified the choices and all images at both sizes.
- [x] Checked 254 layouts for contrast, 44px targets, horizontal overflow and competing primary fills. Review corrected fill detection and failure reporting.
- [x] Added a short note to `docs/DEVELOPMENT.md` on previewing the combined choices and checking computed styles. Build tickets own product docs and interaction tests. No additional follow-up work identified.
