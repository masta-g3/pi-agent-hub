# cockpit-015 · Control Room

**Branch:** `cockpit-015` → `main`

The terminal fleet and web Inbox lead with the outcome, session identity and next action. For you, Working and Resting are display labels; ordering, status and request ownership stay independent. The selected card shows the full request. Follow, pins and the workflow board remain available.

- Inbox selection, Answer, search and Next request preview the session without marking it read or recording an open. The preview sits beside the list on wide screens and has a Back action on phones. Conversation remains explicit. Drafts, receipts and undo stay bound to their original targets.
- `V` inspects evidence on a current ready handoff. Review diff compares one tracked regular text file on disk in the primary working directory with Git `HEAD`. It rejects unsafe paths, limits inputs to 1 MiB and the patch to 256 KiB, and does not modify Git state. Open site accepts only validated HTTP(S) destinations. Both actions recheck request identity and discard stale results.
- `dashboard.siteLinks` lets remote terminal users open the URL on their own computer. The default remains a host browser. Loopback services require port forwarding. Web site actions open a separate tab.

## Verification and documentation

Node and browser suites covered compact layouts, preview navigation, answer and reply state, stale handoffs, Git boundaries and website launch. A private tmux client verified that wrapped link segments retain the full target and Esc leaves the request pending.

Updated the guides and regenerated the README visuals from sample data. The optional phone screenshot check waits for the form on the list; the image was captured from `/#/preview/docs` using a temporary copy of the driver. The standard browser suite does not enable screenshot capture.
