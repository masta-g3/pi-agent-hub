import { orderedSessions } from "./session-order.js";
import { matchesDashboardFilter, matchesFilter as matchesDashboardTextFilter, parseDashboardFilter, type DashboardFilter } from "./dashboard-filter.js";
import type { ManagedSession, RuntimeSession } from "./types.js";

export interface SessionTreeRow {
  id: string;
  kind?: "main" | "subagent";
  parentId?: string;
  listedUnder?: string;
}

/** Where a row hangs in the tree: under its parent, or above one the user removed from the list. */
export const listedParent = (session: Pick<SessionTreeRow, "parentId" | "listedUnder">): string | undefined => session.listedUnder ?? session.parentId;

export interface SessionTreeTrace<T extends SessionTreeRow> {
  owner: T | undefined;
  terminal: T;
  linkedParentIds: readonly string[];
  parents: readonly T[];
  missingParent: boolean;
  cycle: boolean;
}

export interface SessionTreeIndex<T extends SessionTreeRow> {
  get(id: string): T | undefined;
  trace(session: T): SessionTreeTrace<T>;
  descendants(id: string): readonly T[];
}

export function isSubagentSession(session: Pick<ManagedSession, "kind">): boolean {
  return session.kind === "subagent";
}

export function createSessionTreeIndex<T extends SessionTreeRow>(sessions: readonly T[]): SessionTreeIndex<T> {
  const byId = new Map(sessions.map((session) => [session.id, session]));
  const traces = new Map<T, SessionTreeTrace<T>>();
  const childrenByParent = new Map<string, T[]>();
  for (const session of sessions) {
    const parentId = listedParent(session);
    if (!parentId) continue;
    const children = childrenByParent.get(parentId) ?? [];
    children.push(session);
    childrenByParent.set(parentId, children);
  }
  const descendantCache = new Map<string, readonly T[]>();
  return {
    get(id) {
      return byId.get(id);
    },
    descendants(id) {
      const cached = descendantCache.get(id);
      if (cached) return cached;
      const result: T[] = [];
      const queued = new Set<string>([id]);
      const queue = [id];
      for (let index = 0; index < queue.length; index += 1) {
        for (const child of childrenByParent.get(queue[index]!) ?? []) {
          if (queued.has(child.id)) continue;
          queued.add(child.id);
          queue.push(child.id);
          result.push(child);
        }
      }
      descendantCache.set(id, result);
      return result;
    },
    trace(session) {
      const cached = traces.get(session);
      if (cached) return cached;
      const linkedParentIds: string[] = [];
      const linked = new Set<string>();
      let linkedParentId = listedParent(session);
      while (linkedParentId && !linked.has(linkedParentId)) {
        linked.add(linkedParentId);
        linkedParentIds.push(linkedParentId);
        const linkedParent = byId.get(linkedParentId);
        linkedParentId = linkedParent && listedParent(linkedParent);
      }

      const seen = new Set<string>();
      const parents: T[] = [];
      let terminal = session;
      let missingParent = false;
      let cycle = false;
      while (isSubagentSession(terminal)) {
        const parentId = listedParent(terminal);
        if (!parentId) break;
        if (seen.has(parentId)) {
          cycle = true;
          break;
        }
        seen.add(parentId);
        const parent = byId.get(parentId);
        if (!parent) {
          missingParent = true;
          break;
        }
        parents.push(parent);
        terminal = parent;
      }
      const trace: SessionTreeTrace<T> = {
        owner: isSubagentSession(terminal) ? undefined : terminal,
        terminal,
        linkedParentIds,
        parents,
        missingParent,
        cycle,
      };
      traces.set(session, trace);
      return trace;
    },
  };
}

export function sessionDepth(
  session: RuntimeSession,
  sessions: readonly RuntimeSession[],
  tree: SessionTreeIndex<RuntimeSession> = createSessionTreeIndex(sessions),
): number {
  return tree.trace(session).parents.length;
}

export function sessionCascadeIds(sessions: ManagedSession[], id: string): Set<string> {
  return new Set([id, ...createSessionTreeIndex(sessions).descendants(id).map((session) => session.id)]);
}

export function orderedSessionRows(sessions: RuntimeSession[], filter?: string): RuntimeSession[] {
  const visible = filter?.trim() ? treeFilteredSessions(sessions, parseDashboardFilter(filter)) : sessions;
  const visibleIds = new Set(visible.map((session) => session.id));
  const childrenByParent = new Map<string, RuntimeSession[]>();
  const childRows = visible.filter(isSubagentSession);
  for (const child of childRows) {
    const parentId = listedParent(child);
    if (!parentId) continue;
    const children = childrenByParent.get(parentId) ?? [];
    children.push(child);
    childrenByParent.set(parentId, children);
  }

  const rows: RuntimeSession[] = [];
  const added = new Set<string>();
  function addWithChildren(session: RuntimeSession): void {
    if (added.has(session.id)) return;
    rows.push(session);
    added.add(session.id);
    // Ended helpers follow the ones that still exist.
    const children = orderedSessions(childrenByParent.get(session.id) ?? []);
    for (const child of [...children.filter((row) => !row.ended), ...children.filter((row) => row.ended)]) addWithChildren(child);
  }

  for (const parent of orderedSessions(visible.filter((session) => !isSubagentSession(session)))) addWithChildren(parent);
  for (const orphan of orderedSessions(childRows.filter((child) => !visibleIds.has(listedParent(child) ?? "")))) addWithChildren(orphan);
  for (const residual of orderedSessions(childRows.filter((child) => !added.has(child.id)))) addWithChildren(residual);
  return rows;
}

function treeFilteredSessions(sessions: RuntimeSession[], filter: DashboardFilter): RuntimeSession[] {
  const tree = createSessionTreeIndex(sessions);
  const visible = new Map<string, RuntimeSession>();
  for (const session of sessions) {
    if (!matchesDashboardFilter(session, filter, tree)) continue;
    const family = isSubagentSession(session) && listedParent(session)
      ? tree.trace(session).linkedParentIds.flatMap((id) => tree.get(id) ?? [])
      : tree.descendants(session.id).filter(isSubagentSession);
    for (const row of [session, ...family]) visible.set(row.id, row);
  }
  return [...visible.values()];
}

export const matchesFilter = matchesDashboardTextFilter;
