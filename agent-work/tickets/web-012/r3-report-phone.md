# Phone usability test: Project Notes

1. Opened Project Notes in the phone group. The session card showed **CONTEXT: 50k / 200k (25%)** and **CTX 25%**.
2. Pressed Compact in the session card. The receipt said **“Accepted · 07:18 PM”**.
3. Waited 60 seconds, took and viewed `after-60.png`, then closed the card and scrolled through the conversation. The conversation was still shown. It included **“Context compacted from 50k tokens”**. I saw no page error at this point.
4. Immediately after the wait, the session card no longer showed a context number. After the next message, it showed **30k / 200k (15%)**.
5. Sent **“Say hi”** and waited 20 seconds. The agent answered **“Hi! 👋 How can I help you?”**
6. Opened the session card and pressed Compact again. The page said **“Rejected · Nothing to compact (session too small)”**.

## Unclear
- Why did the context number disappear immediately after compaction?
- What minimum session size is needed to compact again?

## Worked well
- The original conversation remained visible, with a clear compaction marker.
- The agent answered the follow-up message, and the second compaction gave a clear rejection reason.
