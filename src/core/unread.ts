import { sessionClosure } from "./session-bucket.js";
import type { ManagedSession, RuntimeSession, SessionAttention, SessionSnooze } from "./types.js";

type AttentionFields = Pick<RuntimeSession, "status" | "context" | "acknowledgedAt" | "dismissedRequestId">;

/**
 * The request a waiting or idle row still has outstanding. A request with an ID is hidden only by a read of that exact
 * ID, so a producer that republishes it stays read and a new ID shows again; a request without an ID is hidden by any
 * read after it was published. Reads, answers and `isUnread` use this, so a snoozed request can still be read.
 */
export function outstandingAttention(session: AttentionFields): SessionAttention | undefined {
  if (session.status !== "waiting" && session.status !== "idle") return undefined;
  const attention = session.context?.attention;
  if (attention?.requestId) return session.dismissedRequestId === attention.requestId ? undefined : attention;
  if (session.acknowledgedAt !== undefined && session.context !== undefined
    && session.acknowledgedAt >= session.context.updatedAt) return undefined;
  return attention;
}

/**
 * The request a row shows as due: the outstanding one unless the last refresh found it snoozed. Placement, request
 * counts and Next request use this.
 */
export function visibleAttention(session: AttentionFields & Pick<RuntimeSession, "deferred">): SessionAttention | undefined {
  return session.deferred ? undefined : outstandingAttention(session);
}

/**
 * The question a subagent waits on while its run goes on, for its own row and its parent's count of hidden requests. It is
 * no request of the user's own: Mark read, placement, Next request and notifications never see it. Only a heartbeat that
 * says it runs now counts, so a silent, interrupted or ended subagent asks nothing.
 */
export function runningQuestion(session: Pick<RuntimeSession, "kind" | "status" | "ended" | "question" | "statusEvidence">): SessionAttention | undefined {
  const evidence = session.statusEvidence;
  return session.kind === "subagent" && !session.ended && session.status === "running"
    && evidence?.reason === "heartbeat-active" && evidence.heartbeat.state === "running" ? session.question : undefined;
}

/** Whether Mark read has anything to do: an outstanding request, or a turn that ended since the user last looked. */
export function isUnread(session: AttentionFields): boolean {
  return outstandingAttention(session) !== undefined || session.status === "waiting";
}

/**
 * A turn that ended since the user last looked and asks nothing: a plain reply. It has its place in NEEDS YOU after the
 * requests, but it is none: request counts, Next request and notifications leave it out, and a snoozed request is no reply.
 */
export function unreadReply(session: AttentionFields & Pick<RuntimeSession, "kind">): boolean {
  return session.kind !== "subagent" && session.status === "waiting" && outstandingAttention(session) === undefined;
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

const SNOOZE_ID_MAX = 256;
const snoozeId = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= SNOOZE_ID_MAX;

/** A persisted snooze with the expected shape; anything else reads as no snooze. */
export function validSnooze(value: unknown): SessionSnooze | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const snooze = value as Record<string, unknown>;
  return snoozeId(snooze.piSessionId) && snoozeId(snooze.requestId) && snoozeId(snooze.revision)
    && typeof snooze.until === "number" && Number.isFinite(snooze.until)
    ? { piSessionId: snooze.piSessionId, requestId: snooze.requestId, revision: snooze.revision, until: snooze.until }
    : undefined;
}

/**
 * The snooze that still applies to this parent's outstanding request, before or after its deadline: same conversation,
 * same request ID, not read and not closed. The deadline is the caller's to compare, so expiry never erases it.
 */
export function effectiveSnooze(session: AttentionFields & Pick<ManagedSession, "kind" | "closure" | "piSessionId" | "snooze">): SessionSnooze | undefined {
  const snooze = validSnooze(session.snooze);
  if (!snooze || session.kind === "subagent" || sessionClosure(session) || session.piSessionId !== snooze.piSessionId) return undefined;
  return outstandingAttention(session)?.requestId === snooze.requestId ? snooze : undefined;
}
