import { createSessionTreeIndex } from "../core/session-tree.js";
import type { TmuxClient } from "../core/tmux.js";
import type { RuntimeSession, SessionAttentionKind } from "../core/types.js";
import { effectiveSnooze } from "../core/unread.js";

export const ATTENTION_DELIVERY_MS = 6_000;
const MAX_SEEN_REQUESTS = 512;

export interface AttentionDeliveryEntry {
  key: string;
  sessionId: string;
  tmuxSession: string;
  requestId: string;
  kind: SessionAttentionKind;
  text: string;
  title: string;
  ownerTitle?: string;
  announcedAt: number;
  expiresAt: number;
  /** A snoozed request this observer saw come due again. */
  reminder?: true;
}

export interface AttentionDeliveryState {
  seen: ReadonlyMap<string, number>;
  active: readonly AttentionDeliveryEntry[];
  /** Requests this observer saw snoozed, by key, with the snooze revision it saw: only these can remind. */
  deferred: ReadonlyMap<string, string>;
  /** The controller's failed-refresh count at this observation: a change means a refresh threw in between. */
  failures: number;
}

export interface AttentionDeliveryObservation {
  state: AttentionDeliveryState;
  active: readonly AttentionDeliveryEntry[];
  fresh: readonly AttentionDeliveryEntry[];
}

export interface AttentionDeliveryRoute {
  deliveries: readonly { client: TmuxClient; entries: readonly AttentionDeliveryEntry[] }[];
  bellEligible: boolean;
}

interface Candidate extends Omit<AttentionDeliveryEntry, "announcedAt" | "expiresAt"> {
  acknowledgedAt?: number;
  /** Already read by its exact ID, for example on the web before this dashboard saw it: never announced. */
  dismissed: boolean;
  /** Its producer request carries a persisted snooze: first seen here, it is not news. */
  snoozed: boolean;
}

export function createAttentionDeliveryState(sessions: readonly RuntimeSession[], now = Date.now(), failures = 0): AttentionDeliveryState {
  const candidates = deliveryCandidates(sessions);
  return { seen: trimSeen(new Map(candidates.map((candidate) => [candidate.key, now]))), active: [], deferred: deferredNow(sessions), failures };
}

export function observeAttentionDelivery(
  previous: AttentionDeliveryState,
  sessions: readonly RuntimeSession[],
  /** The observed refresh's clock: a reminder needs a row's evidence applied by this very refresh. */
  now = Date.now(),
  /** The controller's failed-refresh count: one that threw since the last observation consumes an expiry silently. */
  failures = previous.failures,
): AttentionDeliveryObservation {
  const candidates = deliveryCandidates(sessions);
  const current = new Map(candidates.map((candidate) => [candidate.key, candidate]));
  const liveSessionIds = new Set(sessions.map((session) => session.id));
  const seen = new Map([...previous.seen].filter(([key]) => liveSessionIds.has(sessionIdFromKey(key))));
  const active: AttentionDeliveryEntry[] = [];

  const deferred = deferredNow(sessions);
  for (const entry of previous.active) {
    const candidate = current.get(entry.key);
    if (!candidate || deferred.has(entry.key) || now >= entry.expiresAt || (candidate.acknowledgedAt ?? -1) >= entry.announcedAt) continue;
    active.push({
      ...deliveryPresentation(candidate),
      announcedAt: entry.announcedAt,
      expiresAt: entry.expiresAt,
      ...(entry.reminder ? { reminder: true as const } : {}),
    });
  }

  const fresh: AttentionDeliveryEntry[] = [];
  const byId = new Map(sessions.map((session) => [session.id, session]));
  // A crossing seen after a thrown refresh, or without this refresh's own evidence, is consumed silently.
  for (const [key, revision] of failures !== previous.failures ? [] : previous.deferred) {
    const candidate = current.get(key);
    if (deferred.get(key) === revision || !candidate || !dueAgain(byId.get(candidate.sessionId)!, revision, now)) continue;
    // Once per observed expiry: the snooze leaves `deferred`, so the next tick does not see it cross again.
    const entry: AttentionDeliveryEntry = { ...deliveryPresentation(candidate), announcedAt: now, expiresAt: now + ATTENTION_DELIVERY_MS, reminder: true };
    active.push(entry);
    fresh.push(entry);
  }
  for (const candidate of candidates) {
    if (seen.has(candidate.key)) continue;
    seen.set(candidate.key, now);
    if (candidate.dismissed || candidate.snoozed) continue;
    const entry: AttentionDeliveryEntry = {
      ...deliveryPresentation(candidate),
      announcedAt: now,
      expiresAt: now + ATTENTION_DELIVERY_MS,
    };
    active.push(entry);
    fresh.push(entry);
  }

  active.sort(compareNewestRequest);
  fresh.sort(compareNewestRequest);
  const state = { seen: trimSeen(seen), active, deferred, failures };
  return { state, active, fresh };
}

export function activeAttentionRequest(state: AttentionDeliveryState, sessionId: string): AttentionDeliveryEntry | undefined {
  return state.active.find((entry) => entry.sessionId === sessionId);
}

export function routeAttentionDeliveries(
  entries: readonly AttentionDeliveryEntry[],
  clients: readonly TmuxClient[],
  context: {
    dashboardSession: string;
    dashboardPaneId?: string;
    pins: readonly { sessionId: string; paneId: string }[];
  },
): AttentionDeliveryRoute {
  const pins = new Map(context.pins.map((pin) => [pin.paneId, pin.sessionId]));
  let suppressed = false;
  const deliveries = clients.flatMap((client) => {
    const eligible = entries.filter((entry) => {
      const focusedOnDashboard = client.session === context.dashboardSession && client.paneId === context.dashboardPaneId;
      const focusedOnSession = client.session === entry.tmuxSession;
      const focusedOnPin = client.session === context.dashboardSession && pins.get(client.paneId) === entry.sessionId;
      const isSuppressed = focusedOnDashboard || focusedOnSession || focusedOnPin;
      suppressed ||= isSuppressed;
      return !isSuppressed;
    });
    return eligible.length ? [{ client, entries: eligible }] : [];
  });
  return { deliveries, bellEligible: deliveries.length > 0 && !suppressed };
}

function deliveryCandidates(sessions: readonly RuntimeSession[]): Candidate[] {
  const tree = createSessionTreeIndex([...sessions]);
  const candidates: Candidate[] = [];
  for (const session of sessions) {
    const attention = session.context?.attention;
    if ((session.status !== "waiting" && session.status !== "idle") || !attention?.requestId) continue;
    const row = tree.get(session.id);
    const owner = row ? tree.trace(row).owner : undefined;
    candidates.push({
      key: requestKey(session.id, attention.requestId),
      sessionId: session.id,
      tmuxSession: session.tmuxSession,
      requestId: attention.requestId,
      kind: attention.kind,
      text: attention.text,
      title: session.title,
      ...(owner && owner.id !== session.id ? { ownerTitle: owner.title } : {}),
      ...(session.acknowledgedAt === undefined ? {} : { acknowledgedAt: session.acknowledgedAt }),
      dismissed: session.dismissedRequestId === attention.requestId,
      snoozed: effectiveSnooze(session)?.requestId === attention.requestId,
    });
  }
  return candidates;
}

function compareNewestRequest(left: AttentionDeliveryEntry, right: AttentionDeliveryEntry): number {
  return right.announcedAt - left.announcedAt || right.key.localeCompare(left.key);
}

/** Each request the last refresh found snoozed, by key, with its snooze revision. */
function deferredNow(sessions: readonly RuntimeSession[]): Map<string, string> {
  return new Map(sessions.flatMap((session) => {
    const snooze = session.deferred ? effectiveSnooze(session) : undefined;
    return snooze ? [[requestKey(session.id, snooze.requestId), snooze.revision] as const] : [];
  }));
}

/**
 * The exact snooze `revision` ended by its deadline and its request is still open: a fresh heartbeat that this refresh
 * applied to the row, at or after the deadline, still names it. Evidence a row kept from an earlier tick never counts. An early wake, a read, a replacement, a re-snooze or a failed refresh is silent.
 */
function dueAgain(session: RuntimeSession, revision: string, refreshedAt: number): boolean {
  const snooze = effectiveSnooze(session);
  const evidence = session.statusEvidence;
  return !session.deferred && snooze?.revision === revision && evidence?.heartbeat.freshness === "fresh"
    && evidence.observedAt === refreshedAt && refreshedAt >= snooze.until && session.context?.attention?.requestId === snooze.requestId;
}

function deliveryPresentation(candidate: Candidate): Omit<AttentionDeliveryEntry, "announcedAt" | "expiresAt"> {
  const { acknowledgedAt: _acknowledgedAt, dismissed: _dismissed, snoozed: _snoozed, ...presentation } = candidate;
  return presentation;
}

function requestKey(sessionId: string, requestId: string): string {
  return `${sessionId}\0${requestId}`;
}

function sessionIdFromKey(key: string): string {
  return key.slice(0, key.indexOf("\0"));
}

function trimSeen(seen: Map<string, number>): ReadonlyMap<string, number> {
  if (seen.size <= MAX_SEEN_REQUESTS) return seen;
  const oldest = [...seen].sort((left, right) => left[1] - right[1]).slice(0, seen.size - MAX_SEEN_REQUESTS);
  for (const [key] of oldest) seen.delete(key);
  return seen;
}
