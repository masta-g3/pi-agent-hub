import { loadRegistry } from "../core/registry.js";
import type { SessionMove } from "../core/session-bucket.js";
import { SessionsController } from "./controller.js";

/**
 * An agent files its own session, through the same writes as the user's Archive, Backlog and Restore keys. The registry
 * is only read, never refreshed: pruning belongs to the dashboard. `piSessionId` refuses a row another conversation took.
 */
export async function moveOwnSession(id: string, piSessionId: string | undefined, to: SessionMove): Promise<void> {
  const registry = await loadRegistry();
  const controller = new SessionsController(registry);
  const expected = { piSessionId, strict: true };
  if (to === "done" || to === "abandoned") await controller.closeSession(id, to, expected);
  else if (to === "backlog") await controller.moveSessionToBucket(id, to, undefined, expected);
  else {
    const current = registry.sessions.find((session) => session.id === id);
    await controller.restoreSessionBucket(id, undefined, { ...expected, bucket: current?.bucket, closure: current?.closure });
  }
}
