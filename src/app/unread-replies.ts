import { messageTitle } from "../core/earlier.js";
import { cutText, plainTerminalText } from "../core/terminal-text.js";
import type { SessionsController } from "./controller.js";
import { interactionTarget, type loadSessionInteractionState } from "./session-interaction.js";

const REPLY_CHARS = 240;
/** A bridge that did not answer is asked again no sooner than this. */
const RETRY_MS = 15_000;

/**
 * Reads the first line of each unread reply for its list row: once per ended turn, over the live bridge, into the
 * controller's memory. Call it after a refresh and do not await it there: a slow bridge must not delay a tick. `changed`
 * runs once a row has new text.
 */
export function unreadReplyReader(controller: Pick<SessionsController, "unreadReplies" | "keepReply">, load: typeof loadSessionInteractionState, changed: () => void, clock = Date.now): () => Promise<void> {
  const reading = new Set<string>();
  let failed = new Map<string, number>();
  return async () => {
    const wanted = controller.unreadReplies();
    failed = new Map([...failed].filter(([turn]) => wanted.some((item) => item.turn === turn)));
    await Promise.all(wanted.map(async ({ session, turn }) => {
      const target = interactionTarget(session);
      if (!target || reading.has(turn) || clock() < (failed.get(turn) ?? 0) + RETRY_MS) return;
      reading.add(turn);
      try {
        const { lastMessage, writing, messageDelivery } = await load(target);
        // It already works again: what it says now belongs to the next turn.
        if (writing || messageDelivery === "busy") return;
        if (controller.keepReply(session.id, turn, lastMessage ? cutText(plainTerminalText(messageTitle(lastMessage)), REPLY_CHARS) : "")) changed();
      } catch { failed.set(turn, clock()); } finally { reading.delete(turn); }
    }));
  };
}
