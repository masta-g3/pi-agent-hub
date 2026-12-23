# web-polish-011 Live call gaps

Measured 80 scripted calls on build `79502a0` across the web overview, row, conversation and terminal card. No product changes. The [findings](../tickets/web-polish-011/findings.md) feed web-polish-002.

## Result

Recommend showing the three most recent finished calls separately from the running call, without faster polling. The overview named 42 calls instead of 13 with Log closed. The terminal card named 49 instead of 14 with Details closed, and 67 in either design with Details open by default. Keeping the last 30 calls instead of the first 30 let a reader see all 40 in a burst but removed earlier lines while reading.

## Verification

The [harness](../tickets/web-polish-011/measure.mjs) drove the real extension, controller, bridge and projections in isolation with a fixed clock. All three designs replayed slow, fast, parallel, burst and mixed runs. Every surface caught all four slow calls. Review reproduced the [samples](../tickets/web-polish-011/samples.csv) exactly and checked all 18 table cells. The study measured projected text, not pixels. Pi's own screen was not verified because billed calls were excluded.
