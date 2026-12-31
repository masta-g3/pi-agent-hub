// The conversation transcript both screens show: the dashboard's Conversation view and the phone chat.
// It merges pages from `readConversation()` and nothing else. The phone loads the compiled file as is,
// so this module must import only types and use no Node API.
import type { ConversationItem, ConversationPage, ToolDetail, ToolLine, ToolSection } from "./conversation.js";
import type { ConversationNotice } from "./turn.js";

export interface Transcript {
  branchId?: string;
  /**
   * Revision of the newest page the transcript holds, set only when it took that page whole; the phone sends it back
   * as `since`. A skipped gap or a cleared transcript has none, so the next read returns a page.
   */
  revision?: string;
  /** Cursor for the next older page; absent at the start of the conversation. */
  before?: string;
  items: ConversationItem[];
  /** What closes the newest page, when the transcript holds it; see `ConversationPage`. */
  notice?: ConversationNotice;
  /** The reader is at the end, so new content is shown as it arrives. */
  following: boolean;
  /** Content arrived while the reader was not at the end. */
  newMessages: boolean;
}

export function newTranscript(): Transcript {
  return { branchId: undefined, revision: undefined, before: undefined, items: [], notice: undefined, following: true, newMessages: false };
}

export function clearTranscript(transcript: Transcript): void {
  Object.assign(transcript, newTranscript());
}

const sameItem = (a: ConversationItem, b: ConversationItem) =>
  a.text === b.text && a.role === b.role && a.truncated === b.truncated && a.at === b.at && a.until === b.until && a.toolCallId === b.toolCallId && a.interim === b.interim && a.forkToken === b.forkToken
  && a.moreTools === b.moreTools && JSON.stringify(a.versions) === JSON.stringify(b.versions) && JSON.stringify(a.tools) === JSON.stringify(b.tools)
  && a.morePictures === b.morePictures && JSON.stringify(a.pictures) === JSON.stringify(b.pictures) && JSON.stringify(a.exchange) === JSON.stringify(b.exchange);

/** The items a screen draws: an answer that carries its questionnaire stands for the question too. */
export function shownItems(items: readonly ConversationItem[]): ConversationItem[] {
  const answered = new Set(items.flatMap((item) => item.exchange ? [item.toolCallId] : []));
  return items.filter((item) => item.role !== "question" || !answered.has(item.toolCallId));
}

/**
 * Merge a page into the transcript. `older` is a page loaded with the transcript's `before` cursor.
 * Returns the items added at the end, which are the only ones that can be a reply the user just sent.
 */
export function acceptPage(transcript: Transcript, page: ConversationPage, older = false): ConversationItem[] {
  if (older) {
    // The session moved to another branch while this page was loading.
    if (transcript.branchId !== page.branchId) return [];
  } else if (transcript.branchId !== undefined && transcript.branchId !== page.branchId) clearTranscript(transcript);

  const shown = new Set(transcript.items.map((item) => item.id));
  let added = page.items.filter((item) => !shown.has(item.id));
  if (!older && transcript.items.length && added.length && added.length === page.items.length) {
    // More than a page arrived since the last poll. A gap is never spliced into the transcript:
    // a reader keeps their place, and a follower restarts at the newest page.
    if (!transcript.following) { transcript.newMessages = true; transcript.revision = undefined; transcript.notice = undefined; return []; }
    clearTranscript(transcript);
    added = page.items;
  }

  // An empty transcript, new or just replaced, has no history cursor yet, whatever branch it has seen.
  if (older || !transcript.items.length) transcript.before = page.before;
  const updates = new Map(page.items.map((item) => [item.id, item]));
  const changed = transcript.items.some((item) => updates.has(item.id) && !sameItem(item, updates.get(item.id)!));
  // Unchanged items, and the list itself when nothing differs, keep their identity, so a screen redraws only what changed.
  if (added.length || changed) {
    const kept = changed ? transcript.items.map((item) => {
      const update = updates.get(item.id);
      return update && !sameItem(item, update) ? update : item;
    }) : transcript.items;
    transcript.items = older ? [...added, ...kept] : [...kept, ...added];
  }
  transcript.branchId = page.branchId;
  if (older) return [];
  transcript.revision = page.revision;
  transcript.notice = page.notice;
  if (added.length && !transcript.following) transcript.newMessages = true;
  return added;
}

// ---- a run of work between your message and the agent's reply ----

/** Time worked as the dashboard writes run times, in whole minutes: <1m, 6m, 1h 5m. */
function workedLabel(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "<1m";
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/** Tool calls in a run: the lines the page holds and the calls the bridge only counted. Zero from a bridge without tool lines. */
export const toolCount = (run: readonly ConversationItem[]) => run.reduce((sum, item) => sum + (item.tools?.length ?? 0) + (item.moreTools ?? 0), 0);

/** The skills these calls loaded, in words, and how many calls that were: a skill says more than one tool more. */
function loadedSkills(lines: readonly ToolLine[]): { calls: number; text: string } {
  const loaded = lines.filter((line) => line.tool === "skill" && line.detail && !line.failed);
  const names = [...new Set(loaded.map((line) => line.detail))];
  return { calls: loaded.length, text: names.length > 2 ? `${names.length} skills` : names.length ? `skill${names.length > 1 ? "s" : ""} ${names.join(" and ")}` : "" };
}

/** One part of a run's line; `fault` takes the fault tone. */
export interface SummaryPart { text: string; fault?: true }
/**
 * `Worked 6m · 41 tools · 8 notes`: each part only when known and not zero; a run the page starts inside says so. Calls
 * recorded as failed take the notes' place once the run ended, so a closed line never hides one.
 */
export function runSummary(run: readonly ConversationItem[], before: ConversationItem | undefined, after: ConversationItem | undefined, partial: boolean): SummaryPart[] {
  const start = run[0]!.at ?? (before?.role === "user" ? before.at : undefined);
  const end = after?.role === "assistant" ? after.at : run.at(-1)!.at;
  const skills = loadedSkills(run.flatMap((item) => item.tools ?? []));
  const tools = toolCount(run) - skills.calls;
  const failed = run.reduce((sum, item) => sum + (item.tools?.filter((tool) => tool.failed).length ?? 0), 0);
  const notes = failed ? 0 : run.filter((item) => item.text.trim()).length;
  const more = partial ? "+" : "";
  const parts = [
    partial ? "Worked …" : start !== undefined && end !== undefined ? `Worked ${workedLabel(end - start)}` : "Worked",
    tools && `${tools}${more} ${tools === 1 && !more ? "tool" : "tools"}`,
    notes && `${notes}${more} ${notes === 1 && !more ? "note" : "notes"}`,
    partial && "earlier steps above",
  ].filter((part): part is string => Boolean(part)).map((text): SummaryPart => ({ text }));
  const at = tools ? 2 : 1;
  parts.splice(at, 0, ...(failed ? [{ text: `${failed}${more} failed`, fault: true as const }] : []), ...(skills.text ? [{ text: skills.text }] : []));
  return parts;
}

/** A hunk's `@@` line in words: the lines it covers in the new file, or in the old one when all of them are gone, and Git's context. */
export function hunkLabel(line: string): { lines: string; context: string } | undefined {
  const [, from, before = "1", to, after = "1", context = ""] = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/u.exec(line) ?? [];
  if (from === undefined) return undefined;
  const [start, count] = Number(after) ? [Number(to), Number(after)] : [Number(from), Number(before)];
  return { lines: count > 1 ? `Lines ${start}–${start + count - 1}` : `Line ${start}`, context };
}

export type RunLine = { key: string } & ({ note: ConversationItem } | { tool: ToolLine } | { more: number });
/** A run's notes and tool lines in time order, each under a key that later pages keep. */
export function runLines(run: readonly ConversationItem[]): RunLine[] {
  return run.flatMap((item) => [
    ...(item.text.trim() ? [{ key: item.id, note: item }] : []),
    ...(item.tools ?? []).map((tool, at) => ({ key: tool.call ?? `${item.id}:${at}`, tool })),
    ...(item.moreTools ? [{ key: `${item.id}:more`, more: item.moreTools }] : []),
  ]);
}

/** Consecutive calls of a run between two notes. `at` and `until` are when the first began and the last ended, where known. */
export interface CallGroup { key: string; lines: Exclude<RunLine, { note: ConversationItem }>[]; at?: number; until?: number }
export type RunPart = CallGroup | { key: string; note: ConversationItem };
/** A run in the order it happened: its notes, and between them each run of consecutive calls as one group. */
export function runParts(run: readonly ConversationItem[]): RunPart[] {
  const parts: RunPart[] = [];
  for (const item of run) for (const line of runLines([item])) {
    if ("note" in line) { parts.push(line); continue; }
    const last = parts.at(-1);
    const open = last && !("note" in last) ? last : undefined;
    const group: CallGroup = open ?? { key: line.key, lines: [], ...(item.at === undefined ? {} : { at: item.at }) };
    if (!open) parts.push(group);
    group.lines.push(line);
    // Its end is the newest item's: unknown there, unknown for the group.
    if (item.until === undefined) delete group.until; else group.until = item.until;
  }
  return parts;
}
/** The call of a group that holds one: its own line says more than a line that counts it. */
export function soleCall({ lines }: CallGroup): { key: string; tool: ToolLine } | undefined {
  const [line] = lines;
  return lines.length === 1 && line && "tool" in line ? line : undefined;
}
const partTools = (part: RunPart) => "note" in part ? 0 : part.lines.reduce((sum, line) => sum + ("more" in line ? line.more : 1), 0);
/** A closed group's line: its calls, the failed ones, the skills it loaded, and the time from the first call to the last end. */
export function groupSummary(group: CallGroup): SummaryPart[] {
  const failed = group.lines.filter((line) => "tool" in line && line.tool.failed).length;
  const time = group.at === undefined || group.until === undefined ? "" : spanLabel(group.until - group.at);
  const skills = loadedSkills(group.lines.flatMap((line) => "tool" in line ? [line.tool] : []));
  const tools = partTools(group) - skills.calls;
  return [...(tools ? [{ text: `${tools} ${tools === 1 ? "tool" : "tools"}` }] : []), ...(failed ? [{ text: `${failed} failed`, fault: true as const }] : []), ...(skills.text ? [{ text: skills.text }] : []), ...(time ? [{ text: time }] : [])];
}
/** What the key above a long running turn holds: `12 earlier notes, 80 tools`; `partial` when still earlier ones are not loaded. */
export function partsSummary(parts: readonly RunPart[], partial = false): string {
  const more = partial ? "+" : "";
  const notes = parts.filter((part) => "note" in part).length;
  const tools = parts.reduce((sum, part) => sum + partTools(part), 0);
  const part = (count: number, word: string) => count && `${count}${more} ${word}${count === 1 && !more ? "" : "s"}`;
  return [part(notes, "earlier note"), part(tools, notes ? "tool" : "earlier tool")].filter(Boolean).join(", ");
}

/** A short time as a call's line writes it; nothing under a second. */
function spanLabel(ms: number): string {
  const seconds = Math.round(ms / 1000);
  return seconds < 1 ? "" : seconds < 60 ? `${seconds}s` : seconds < 3600 ? `${Math.floor(seconds / 60)}m ${seconds % 60}s` : `${Math.floor(seconds / 3600)}h ${Math.floor(seconds % 3600 / 60)}m`;
}

/** A running call's words with its time so far, which each screen's own clock moves; no time when its start is unknown. */
export const runningLabel = (at: number | undefined, now: number) => ["Running", at === undefined ? "" : spanLabel(now - at)].filter(Boolean).join(" ");
/** The room of a running call's words up to `Running 59m 59s`, held from the start, so the line keeps its place as time passes. */
export const RUNNING_CELLS = 15;

/** How a call ended, in words: `failed` takes the fault tone and `running` the live one; `done` only marks a command, from an extension that tells failures apart. */
export function callResult({ tool, call, pending, failed, at, ms, added, removed }: ToolLine, live: boolean, now: number): { state?: "running" | "stopped" | "failed" | "done"; text: string } {
  if (pending && !live) return { state: "stopped", text: "No result" };
  if (pending && ms === undefined) return { state: "running", text: runningLabel(at, now) };
  const time = spanLabel(ms ?? 0);
  if (failed) return { state: "failed", text: ["Failed", time].filter(Boolean).join(" ") };
  const change = added === undefined || removed === undefined ? "" : [added && `+${added}`, removed && `−${removed}`].filter(Boolean).join(" ");
  return { ...(tool === "bash" && call && !pending ? { state: "done" as const } : {}), text: [change, time].filter(Boolean).join(" ") };
}

export const sizeLabel = (bytes: number) => bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
const LEFT_OUT = ({ lines, bytes }: { lines: number; bytes: number }) => `${lines > 1 ? `${lines} lines, ` : ""}${sizeLabel(bytes)} left out`;
/** The opened call as both screens show it: nothing its own line already says in full, and a word where there is no text. */
export function callParts(line: ToolLine, detail: ToolDetail, live: boolean): { path?: string; sections: (ToolSection & { leftOut?: string })[]; notes: string[] } {
  const said = (text: string) => text.trim() === line.detail;
  const path = detail.path !== undefined && !said(detail.path) && !(line.detail && detail.path.endsWith(`/${line.detail}`)) ? detail.path : undefined;
  const sections = detail.sections.filter((section) => section.label !== "Command" || !said(section.text))
    .map((section) => section.skipped ? { ...section, leftOut: LEFT_OUT(section.skipped) } : section);
  const notes = (detail.pictures ?? []).map(({ bytes }) => `Picture · ${sizeLabel(bytes)}`);
  const answered = detail.sections.some((section) => section.label !== "Command" && section.label !== "Arguments");
  if (detail.pending) notes.push(live ? "No result yet. It shows here once Pi records it." : "No result was recorded.");
  else if (!answered && !notes.length) notes.push("No output");
  return { ...(path ? { path } : {}), sections, notes };
}

/** The file a patch names, by the list's own path; an empty patch names none. */
export const patchPath = (patch: string): string | undefined => /^\+\+\+ b\/(.*)$/mu.exec(patch)?.[1];
/** A list's files as both surfaces show them: older ones fold under one line. */
export const splitOlder = <File extends { older?: true }>(files: readonly File[]): { recent: File[]; older: File[] } =>
  ({ recent: files.filter((file) => !file.older), older: files.filter((file) => file.older) });
export const olderLabel = (count: number): string => `${count} older, from before this session`;

/**
 * What else changed besides the one file a review shows, in words, without the files a list folds. A list cut short has
 * no number: the age of the rest is unknown. Undefined when nothing else changed, when a repository could not be read, or
 * when the list does not say which file is shown: one in another worktree has other neighbours.
 */
export function otherChanges(repos: readonly { files: readonly { path: string; older?: true }[]; more: number; error?: string }[], shown: string | undefined): string | undefined {
  const files = repos.flatMap((repo) => repo.files);
  const ages = new Set(files.filter((file) => file.path === shown).map((file) => Boolean(file.older)));
  if (repos.some((repo) => repo.error) || ages.size !== 1) return undefined;
  if (repos.some((repo) => repo.more)) return "Other changed files";
  const count = splitOlder(files).recent.length - (ages.has(false) ? 1 : 0);
  return count ? `${count} other ${count === 1 ? "file" : "files"} changed` : undefined;
}
