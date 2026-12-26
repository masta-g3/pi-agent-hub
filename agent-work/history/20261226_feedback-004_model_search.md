**Feature:** feedback-004 → Model search

The web model panel opens with its search ready over every model Hub lists, and shows the models used most first.

- `rankByUse()` in `src/core/usage.ts` ranks models by messages in the last 30 days, in the producer's time zone, on exact provider and model ids. `GET /api/sessions/<id>/models` sends the ranks, never the counts.
- At rest the panel shows the current model, then the most used, then Pi's order: five rows in all, then `All models…`. Without usage data the order is Pi's, as before. When the ranked rows span several providers, each names its own; the full and filtered lists keep provider headings.
- Clearing the filter returns to the short list, also after `All models…`. Apply never acts on a hidden model.
- With a mouse the search takes the first focus; on touch the chosen row does, so no on-screen keyboard opens by itself. The page cannot detect a hardware keyboard on a touch device, so a letter typed on a row moves to the search. In an empty search, left and right change the effort.
- Not included: the dashboard, which has no model picker; favourites; changes to the bridge.
- Checks: `npm test` 2,649 passed with 1 skipped, package check, and all web checks. `code-critic` had no findings.
- Reflection: the **Model and thinking** passage in `docs/STRUCTURE.md` covers the order and focus, and no longer says the list stops at 60 models.
