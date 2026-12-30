import { isAbsolute } from "node:path";
import { finiteNumber, isObject, nonnegativeFinite } from "./atomic-json.js";
import type { PiAgentHubContextV1, SessionAttention, SessionProgress, RemainingItem, WorktreeLifecycleRepository, WorktreeLifecycleSnapshot } from "./types.js";

const TICKET_ID_MAX = 80;
const SUBTITLE_MAX = 64;
const DESCRIPTION_MAX = 240;
const ATTENTION_MAX = 150;
const ATTENTION_TITLE_MAX = 80;
const ATTENTION_REQUEST_ID_MAX = 64;
const RECOMMENDATION_MAX = 150;
const REPLY_MAX = 150;
const ARTIFACT_MAX = 1024;
const GOAL_MAX = 80;
const REMAINING_MAX = 16;
const REMAINING_LABEL_MAX = 16;
const REMAINING_DETAIL_MAX = 80;
const WORKTREE_ID_MAX = 128;
const WORKTREE_PRODUCER_MAX = 80;
const WORKTREE_PATH_MAX = 1024;
const WORKTREE_BRANCH_MAX = 240;
const WORKTREE_ISSUE_MAX = 240;
const WORKTREE_REPOSITORY_MAX = 16;

export function parseSessionContext(value: unknown): PiAgentHubContextV1 | undefined {
  if (!isObject(value) || value.version !== 1 || !finiteNumber(value.updatedAt)) return undefined;
  const ticket = parseTicket(value.ticket);
  if (value.ticket !== undefined && !ticket) return undefined;
  const attention = parseAttention(value.attention);
  if (value.attention !== undefined && !attention) return undefined;
  // Optional producer decorations are isolated: malformed lifecycle data must
  // not hide otherwise valid ticket, attention, or liveness metadata.
  const worktree = parseWorktreeLifecycle(value.worktree);
  const progress = parseProgress(value.progress);
  const remaining = parseRemaining(value.remaining);
  return {
    version: 1,
    updatedAt: value.updatedAt,
    ...(ticket ? { ticket } : {}),
    ...(attention ? { attention } : {}),
    ...(progress ? { progress } : {}),
    ...(worktree ? { worktree } : {}),
    ...(remaining ? { remaining } : {}),
  };
}

export function parseWorktreeLifecycle(value: unknown): WorktreeLifecycleSnapshot | undefined {
  if (!isObject(value) || value.version !== 1) return undefined;
  const recordId = boundedText(value.recordId, WORKTREE_ID_MAX);
  const producer = boundedText(value.producer, WORKTREE_PRODUCER_MAX);
  if (!recordId || !producer || !nonnegativeInteger(value.revision) || !nonnegativeFinite(value.updatedAt)) return undefined;
  if (value.cleared === true) {
    if (value.repositories !== undefined) return undefined;
    return { version: 1, recordId, producer, revision: value.revision, updatedAt: value.updatedAt, cleared: true };
  }
  if (!Array.isArray(value.repositories) || value.repositories.length < 1 || value.repositories.length > WORKTREE_REPOSITORY_MAX) return undefined;
  const repositories = value.repositories.map(parseWorktreeRepository);
  if (repositories.some((item) => !item)) return undefined;
  const paths = new Set(repositories.map((item) => item!.worktreePath));
  if (paths.size !== repositories.length || repositories.filter((item) => item!.role === "primary").length !== 1) return undefined;
  return { version: 1, recordId, producer, revision: value.revision, updatedAt: value.updatedAt, repositories: repositories as WorktreeLifecycleRepository[] };
}

function parseWorktreeRepository(value: unknown): WorktreeLifecycleRepository | undefined {
  if (!isObject(value)) return undefined;
  const sourcePath = boundedRawText(value.sourcePath, WORKTREE_PATH_MAX);
  const worktreePath = boundedRawText(value.worktreePath, WORKTREE_PATH_MAX);
  const branch = boundedRawText(value.branch, WORKTREE_BRANCH_MAX);
  if (!sourcePath || !worktreePath || !isAbsolute(sourcePath) || !isAbsolute(worktreePath) || !branch || (value.role !== "primary" && value.role !== "additional")
    || !["active", "awaiting-merge", "cleanup-pending", "check-needed", "cleaned"].includes(String(value.state))) return undefined;
  if (value.outcome !== undefined && value.outcome !== "merged" && value.outcome !== "discarded") return undefined;
  if (value.verifiedAt !== undefined && !nonnegativeFinite(value.verifiedAt)) return undefined;
  const issue = optionalText(value.issue, WORKTREE_ISSUE_MAX);
  if (issue === null || (value.branchDeleted !== undefined && typeof value.branchDeleted !== "boolean")) return undefined;
  return {
    sourcePath, worktreePath, branch, role: value.role, state: value.state as WorktreeLifecycleRepository["state"],
    ...(value.outcome ? { outcome: value.outcome as WorktreeLifecycleRepository["outcome"] } : {}),
    ...(typeof value.verifiedAt === "number" ? { verifiedAt: value.verifiedAt } : {}),
    ...(issue ? { issue } : {}),
    ...(typeof value.branchDeleted === "boolean" ? { branchDeleted: value.branchDeleted } : {}),
  };
}

function parseTicket(value: unknown): PiAgentHubContextV1["ticket"] | undefined {
  if (!isObject(value)) return undefined;
  const id = boundedText(value.id, TICKET_ID_MAX);
  if (!id) return undefined;
  const subtitle = optionalText(value.subtitle, SUBTITLE_MAX);
  const description = optionalText(value.description, DESCRIPTION_MAX);
  if (subtitle === null || description === null) return undefined;
  return { id, ...(subtitle ? { subtitle } : {}), ...(description ? { description } : {}) };
}

function parseAttention(value: unknown): SessionAttention | undefined {
  if (!isObject(value) || !["ready", "question", "blocked"].includes(String(value.kind))) return undefined;
  const requestId = optionalText(value.requestId, ATTENTION_REQUEST_ID_MAX);
  const text = boundedText(value.text, ATTENTION_MAX);
  if (requestId === null || !text) return undefined;
  // Optional handoff details are isolated so a malformed one cannot hide the request.
  const title = boundedText(value.title, ATTENTION_TITLE_MAX);
  const recommendation = boundedText(value.recommendation, RECOMMENDATION_MAX);
  // A question is answered by its options.
  const reply = value.kind === "question" ? undefined : boundedText(value.reply, REPLY_MAX);
  const artifact = artifactText(value.artifact);
  return {
    ...(requestId ? { requestId } : {}),
    kind: value.kind as SessionAttention["kind"],
    text,
    ...(title ? { title } : {}),
    ...(recommendation ? { recommendation } : {}),
    ...(reply ? { reply } : {}),
    ...(artifact ? { artifact } : {}),
  };
}

function parseProgress(value: unknown): SessionProgress | undefined {
  if (!isObject(value) || !finiteNumber(value.updatedAt)) return undefined;
  const goal = boundedText(value.goal, GOAL_MAX);
  return goal ? { goal, updatedAt: value.updatedAt } : undefined;
}

/** All or nothing: a partial list would say that less is left than there is. */
function parseRemaining(value: unknown): RemainingItem[] | undefined {
  if (!Array.isArray(value) || value.length < 1 || value.length > REMAINING_MAX) return undefined;
  const items: RemainingItem[] = [];
  for (const item of value) {
    const label = isObject(item) ? boundedText(item.label, REMAINING_LABEL_MAX) : undefined;
    const detail = isObject(item) ? optionalText(item.detail, REMAINING_DETAIL_MAX) : null;
    if (!label || detail === null) return undefined;
    items.push({ label, ...(detail ? { detail } : {}) });
  }
  return items;
}

// Paths keep internal whitespace; terminal controls are rejected before display or copy.
export function artifactText(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  return text && [...text].length <= ARTIFACT_MAX && !/[\x00-\x1f\x7f-\x9f]/u.test(text) ? text : undefined;
}

function optionalText(value: unknown, max: number): string | undefined | null {
  if (value === undefined) return undefined;
  return boundedText(value, max) || null;
}

function boundedText(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.trim().replace(/\s+/gu, " ");
  return text && [...text].length <= max ? text : undefined;
}

function boundedRawText(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  return text && [...text].length <= max && !/[\r\n\0]/u.test(text) ? text : undefined;
}

function nonnegativeInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}
