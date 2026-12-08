import type { RuntimeSession, SessionAttention } from "./types.js";

/**
 * The request a waiting or idle row shows. A request with an ID is hidden only by a read of that exact ID, so a
 * producer that republishes it stays read and a new ID shows again; a request without an ID is hidden by any read
 * after it was published.
 */
export function visibleAttention(session: Pick<RuntimeSession, "status" | "context" | "acknowledgedAt" | "dismissedRequestId">): SessionAttention | undefined {
  if (session.status !== "waiting" && session.status !== "idle") return undefined;
  const attention = session.context?.attention;
  if (attention?.requestId) return session.dismissedRequestId === attention.requestId ? undefined : attention;
  if (session.acknowledgedAt !== undefined && session.context !== undefined
    && session.acknowledgedAt >= session.context.updatedAt) return undefined;
  return attention;
}

/** Whether Mark read has anything to do: a shown request, or a turn that ended since the user last looked. */
export function isUnread(session: Pick<RuntimeSession, "status" | "context" | "acknowledgedAt" | "dismissedRequestId">): boolean {
  return visibleAttention(session) !== undefined || session.status === "waiting";
}

/**
 * The request ID a read records. Mark read records the request it was given; opening records a handoff's ID but never
 * a question's or blocker's, because reading those does not answer them.
 */
export function readRequestId(session: Pick<RuntimeSession, "context">, requestId: string | undefined, dismiss: boolean): string | undefined {
  if (dismiss) return requestId;
  const attention = session.context?.attention;
  if (!attention?.requestId || attention.kind === "question" || attention.kind === "blocked") return undefined;
  return attention.requestId;
}
