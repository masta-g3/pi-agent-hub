import { outcomeHeadline } from "./row-lead.js";
import { sessionSection, type SessionSection } from "./session-bucket.js";
import type { SessionTreeIndex } from "./session-tree.js";
import type { RuntimeSession, SessionStatus } from "./types.js";
import { runningQuestion, visibleAttention } from "./unread.js";

export const DASHBOARD_LIFECYCLES: readonly SessionSection[] = ["active", "backlog", "archived"];

export interface DashboardFilter {
  text?: string;
  lifecycle: Set<SessionSection>;
  /** Exact `status:` token: the session's own runtime status. */
  status?: SessionStatus;
  /** Exact `group:` token: the session's group label. */
  group?: string;
  /** `is:later`: parents whose request is snoozed now. */
  later?: true;
}

export interface DashboardFilterState {
  text?: string;
  lifecycle: SessionSection[];
  status?: SessionStatus;
  group?: string;
  later?: true;
}

export const LATER_FILTER = "is:later";

const SESSION_STATUSES: readonly SessionStatus[] = ["starting", "running", "waiting", "idle", "error", "stopped"];

export function allDashboardLifecycles(): Set<SessionSection> {
  return new Set(DASHBOARD_LIFECYCLES);
}

/**
 * Whitespace-separated words. Inside a `group:` word a double-quoted run (backslash escapes `"` and `\\`) keeps
 * spaces, so group names round-trip; quotes in free text stay literal.
 */
function filterWords(value: string): string[] {
  const words: string[] = [];
  let word = "";
  let quoted = false;
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index]!;
    const groupWord = /^group:/iu.test(word);
    if (quoted && char === "\\" && index + 1 < value.length) { word += value[++index]; continue; }
    if (char === '"' && (quoted || groupWord)) { quoted = !quoted; continue; }
    if (!quoted && /\s/u.test(char)) {
      if (word) words.push(word);
      word = "";
      continue;
    }
    word += char;
  }
  if (word) words.push(word);
  return words;
}

function quoteFilterValue(value: string): string {
  return /^[^\s"\\]+$/u.test(value) ? value : `"${value.replace(/["\\]/gu, (char) => `\\${char}`)}"`;
}

export function parseDashboardFilter(value: string | undefined): DashboardFilter {
  const textParts: string[] = [];
  let lifecycle: Set<SessionSection> | undefined;
  let status: SessionStatus | undefined;
  let group: string | undefined;
  let later = false;
  for (const part of filterWords(value?.trim() ?? "")) {
    const lower = part.toLowerCase();
    if (lower === LATER_FILTER) {
      later = true;
      continue;
    }
    // An unknown status and a bare `group:` stay text: a typo narrows the fleet instead of dropping the
    // filter, and typing "group: api" still reads as words.
    const statusValue = lower.startsWith("status:") ? lower.slice("status:".length) : undefined;
    if (statusValue !== undefined && SESSION_STATUSES.includes(statusValue as SessionStatus)) {
      status = statusValue as SessionStatus;
      continue;
    }
    if (lower.startsWith("group:") && part.length > "group:".length) {
      group = part.slice("group:".length);
      continue;
    }
    if (!lower.startsWith("lifecycle:")) {
      if (part) textParts.push(part);
      continue;
    }
    const rawValues = part.slice("lifecycle:".length).toLowerCase().split(",");
    const valid = rawValues.filter((item): item is SessionSection => DASHBOARD_LIFECYCLES.includes(item as SessionSection));
    if (rawValues.length === 1 && rawValues[0] === "") {
      lifecycle = new Set();
    } else if (valid.length > 0) {
      lifecycle = new Set(valid);
    }
  }
  const text = textParts.join(" ");
  return {
    lifecycle: lifecycle ?? allDashboardLifecycles(),
    ...(status ? { status } : {}),
    ...(group ? { group } : {}),
    ...(later ? { later: true as const } : {}),
    ...(text ? { text } : {}),
  };
}

export function dashboardFilterFromState(value: unknown): DashboardFilter | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const state = value as { text?: unknown; lifecycle?: unknown; status?: unknown; group?: unknown; later?: unknown };
  if (!Array.isArray(state.lifecycle)) return undefined;
  const lifecycle = [...new Set(state.lifecycle.filter((item): item is SessionSection => DASHBOARD_LIFECYCLES.includes(item as SessionSection)))];
  const text = typeof state.text === "string" ? state.text.trim() : "";
  const status = SESSION_STATUSES.find((candidate) => candidate === state.status);
  const group = typeof state.group === "string" && state.group ? state.group : undefined;
  return { lifecycle: new Set(lifecycle), ...(status ? { status } : {}), ...(group ? { group } : {}), ...(state.later === true ? { later: true as const } : {}), ...(text ? { text } : {}) };
}

export function dashboardFilterState(filter: DashboardFilter): DashboardFilterState {
  const lifecycle = DASHBOARD_LIFECYCLES.filter((section) => filter.lifecycle.has(section));
  return {
    lifecycle,
    ...(filter.status ? { status: filter.status } : {}),
    ...(filter.group ? { group: filter.group } : {}),
    ...(filter.later ? { later: true as const } : {}),
    ...(filter.text?.trim() ? { text: filter.text.trim() } : {}),
  };
}

export function serializeDashboardFilter(filter: DashboardFilter): string | undefined {
  const lifecycle = DASHBOARD_LIFECYCLES.filter((section) => filter.lifecycle.has(section));
  const allSelected = lifecycle.length === DASHBOARD_LIFECYCLES.length;
  const parts = [
    ...(!allSelected ? [`lifecycle:${lifecycle.join(",")}`] : []),
    ...(filter.status ? [`status:${filter.status}`] : []),
    ...(filter.group ? [`group:${quoteFilterValue(filter.group)}`] : []),
    ...(filter.later ? [LATER_FILTER] : []),
    ...(filter.text?.trim() ? [filter.text.trim()] : []),
  ];
  return parts.length ? parts.join(" ") : undefined;
}

export function matchesDashboardFilter(
  session: RuntimeSession,
  filter: DashboardFilter,
  tree?: SessionTreeIndex<RuntimeSession>,
): boolean {
  if (!filter.lifecycle.has(effectiveLifecycle(session, tree))) return false;
  // An ended helper is only a record: `status:stopped` finds sessions.
  if (filter.status && (session.ended || session.status !== filter.status)) return false;
  if (filter.group !== undefined && session.group !== filter.group) return false;
  if (filter.later && !session.deferred) return false;
  if (!filter.text) return true;
  return searchableValues(session, tree).some((value) => value.toLowerCase().includes(filter.text!.toLowerCase()));
}

export function matchesFilter(session: RuntimeSession, filter: string): boolean {
  return matchesDashboardFilter(session, parseDashboardFilter(filter));
}

export function effectiveLifecycle(session: RuntimeSession, tree?: SessionTreeIndex<RuntimeSession>): SessionSection {
  if (!tree) return sessionSection(session);
  const trace = tree.trace(session);
  const owner = trace.owner ?? trace.terminal;
  return sessionSection(owner);
}

export function searchableValues(session: RuntimeSession, tree?: SessionTreeIndex<RuntimeSession>): string[] {
  const lifecycle = tree ? effectiveLifecycle(session, tree) : sessionSection(session);
  const lens = session.workflow?.lens ?? session.lens;
  const attention = visibleAttention(session) ?? runningQuestion(session);
  return [
    session.title,
    session.group,
    basename(session.cwd),
    ...(session.additionalCwds ?? []).map(basename),
    session.status,
    lifecycle,
    session.agentName ?? "",
    session.taskPreview ?? "",
    session.context?.ticket?.id ?? "",
    session.context?.ticket?.subtitle ?? "",
    session.context?.ticket?.description ?? "",
    session.workflow?.ticketId ?? "",
    session.context?.attention?.kind ?? "",
    session.context?.attention?.text ?? "",
    ...(attention ? [outcomeHeadline(attention)] : []),
    session.workflow?.activity?.label ?? "",
    lens?.doing ?? "",
    ...(lens?.stages ?? []).map((stage) => stage.label),
  ];
}

function basename(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}
