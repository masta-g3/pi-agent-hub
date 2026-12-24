# Show finished calls without calling them live

**Recommend Recent.** Show three finished calls below **Now** on the web overview and terminal card. Keep older calls in terminal Details. Between calls, say **Last** on the web row and conversation header, whether the list is open or closed. Keep the list itself unchanged.

**Defaults matter.** Web Log starts closed. Opening it today already shows the same 42 calls as Recent. Terminal Details starts open on the unpinned fleet card once Hub has status data. Recent moves those calls up; it adds 35 names only if you close Details.

**Named out of 80 · median seconds from start to first appearance · names left after the final refresh**. Counts sum five runs, each watched for three seconds after the turn. Last 30 changes only which calls reach the open list.

| Surface | Today | Recent | Last 30 |
|---|---:|---:|---:|
| Web overview, Log closed today | 13 · 1.4 · 0 | **42 · 1.2 · 15** | 13 · 1.4 · 0 |
| Web row | 14 · 0.9 · 0 | 14 · 0.9 · 0 | 14 · 0.9 · 0 |
| Conversation closed | 14 · 0.9 · 0 | **19 · 0.9 · 0** | 14 · 0.9 · 0 |
| Conversation open, including live line | 71 · 0.8 · 70 | 71 · 0.7 · 70 | **80 · 0.7 · 70** |
| Terminal card, Details open | 67 · 0.9 · 28 | 67 · 0.9 · 28 | 67 · 0.9 · 28 |
| Terminal card, Details closed | 14 · 0.9 · 0 | **49 · 0.8 · 15** | 14 · 0.9 · 0 |

**Why calls vanish.** The extension batches updates for 750 ms and names one running call. Hub reads every second; overview and conversation details refresh every 1.5 s. Every surface caught all four slow calls. The overview caught 0 of 12 fast calls and 3 of 12 parallel calls. The row already uses the last call, but **Doing** hid all 12 in the mix. Recent adds history: the overview still caught just 9 of 80 before they ended.

**Trade-off.** Without a note, the list kept calls 1–30 of 40. The live line also flashed 32. Last 30 showed all 40 over time but dropped 1–10 while reading. Recent takes three lines and can include the previous turn. Neither shows live thoughts: sending them in heartbeats would break the rule against storing prose and tool output there.

**Cost across five runs.** All designs: 59 heartbeat writes (47,741 bytes), 44 web requests, 78 Pi reads (50,349 bytes). Web replies in table order: 65,547 / 65,715 / 65,547 bytes uncompressed. Median harness CPU: 267 / 287 / 274 ms over five passes; ranges overlap. Change `web/app.js` (labels and Log), `src/web/inbox.ts` (last call) and `src/tui/layout.ts` (move three lines).

[Script](measure.mjs) · [Missed calls and delays](samples.csv). Fixed clock, real Hub and bridge, projected text rather than pixels. Pi's own screen was not verified: no billed model calls.
