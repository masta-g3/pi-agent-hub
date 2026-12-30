import { createHash, randomUUID } from "node:crypto";
import { linkSync, lstatSync, realpathSync, unlinkSync, type BigIntStats } from "node:fs";
import { mkdir, open, readFile, realpath } from "node:fs/promises";
import Module from "node:module";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { ExtensionAPI, SessionEntry, SessionManager } from "@earendil-works/pi-coding-agent";
import { isObject, syncDirSync } from "../core/atomic-json.js";
import { forkPromptText, forkPromptToken } from "../core/conversation.js";
import { effectiveSessionCwd, isMultiRepo, multiRepoWorkspaceDir } from "../core/multi-repo.js";
import { registryPath } from "../core/paths.js";
import { loadRegistry, withRegistryLock } from "../core/registry.js";
import { isWorktreeSession } from "../core/worktree.js";
import { FORK_PREPARATION_MS, FORK_VERSION_ERROR, INTERACTION_TIMEOUT_MS, isForkUuid, type ForkDelivery, type ForkPreparation, type ForkSelection, type InteractionRequest } from "../core/session-interaction.js";
import { detachedReset, verifyDetachedReset } from "./fork-compact.js";
import type { InteractionAdapter } from "./session-interaction.js";

export type ForkSdk = Pick<typeof import("@earendil-works/pi-coding-agent"), "VERSION" | "SessionManager" | "CURRENT_SESSION_VERSION">;
export type Source = Pick<SessionManager, "getSessionFile" | "getSessionDir" | "getCwd" | "getHeader">;
export type DetachedEntry = { customType: string; data: unknown };

export function supportsHistoricalFork(version: string): boolean {
  const match = /^(\d+)\.(\d+)\.\d+$/.exec(version);
  return Boolean(match && (Number(match[1]) > 1 || Number(match[1]) === 1 && Number(match[2]) >= 11));
}

/** Compiled extensions can resolve Hub's peer instead of the CLI's Pi, and Pi ships a bundled
 * and a modular build with separate classes. Each CLI file sits beside its own build's index.js.
 * Trust only the build whose SessionManager owns this live conversation. Ask the CLI's build first:
 * it is already loaded, while the peer can be a second full copy of Pi that stays in memory. */
export async function runningForkSdk(manager: unknown, entry = process.argv[1]): Promise<ForkSdk | undefined> {
  const [host] = await Promise.allSettled([hostSdk(entry)]);
  if (host.status === "fulfilled" && host.value && manager instanceof host.value.SessionManager) return host.value;
  const sdk = await import("@earendil-works/pi-coding-agent");
  if (manager instanceof sdk.SessionManager) return sdk;
  // The CLI's files can be gone, for example after an upgrade. That matters only when the peer is not the owner either.
  if (host.status === "rejected") throw host.reason;
}

async function hostSdk(entry: string | undefined): Promise<ForkSdk | undefined> {
  if (!entry || !("findPackageJSON" in Module) || typeof Module.findPackageJSON !== "function") return;
  const cli = await realpath(entry);
  const path = Module.findPackageJSON("./", cli);
  if (!path || JSON.parse(await readFile(path, "utf8")).name !== "@earendil-works/pi-coding-agent") return;
  return import(pathToFileURL(join(dirname(cli), "index.js")).href);
}

function validatePrefix(prefix: readonly SessionEntry[]): void {
  const ids = new Set<string>();
  let parent: string | null = null;
  for (const entry of prefix) {
    if (!entry.id || ids.has(entry.id) || entry.parentId !== parent
      || (entry.type === "label" || entry.type === "context_edit") && !ids.has(entry.targetId)
      || entry.type === "branch_summary" && !ids.has(entry.fromId)
      || entry.type === "compaction" && entry.id !== entry.firstKeptEntryId && !ids.has(entry.firstKeptEntryId)) {
      throw new Error("Incomplete conversation history");
    }
    ids.add(entry.id);
    parent = entry.id;
  }
}

/** Pi's public manager supplies every entry, including the header. Never open the source. */
export async function stageHistoricalFork(sdk: ForkSdk, source: Source, cwd: string, prefix: SessionEntry[], reset: DetachedEntry[], attempt?: string) {
  if (!supportsHistoricalFork(sdk.VERSION)) throw new Error(FORK_VERSION_ERROR);
  const parentSession = source.getSessionFile();
  if (!parentSession || sdk.CURRENT_SESSION_VERSION !== 3 || source.getHeader()?.version !== sdk.CURRENT_SESSION_VERSION) throw new Error("Unsupported Pi session format");
  validatePrefix(prefix);
  if (!attempt && reset.length) throw new Error("Missing fork attempt");
  verifyDetachedReset(prefix, reset, attempt ?? "");
  const { SessionManager } = sdk;
  const dir = source.getSessionDir();
  const target = SessionManager.create(cwd, dir === SessionManager.create(source.getCwd()).getSessionDir() ? undefined : dir, { parentSession });
  const header = target.getHeader()!;
  const file = target.getSessionFile()!;
  const detached = SessionManager.inMemory(cwd, undefined, [header, ...prefix]);
  const projection = JSON.stringify(detached.buildSessionContext());
  for (const entry of reset) detached.appendCustomEntry(entry.customType, entry.data);
  const entries = detached.getBranch();
  const temporary = join(dirname(file), `.hub-${randomUUID()}.tmp`);
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const handle = await open(temporary, "wx", 0o600);
  let identity: BigIntStats | undefined;
  const owned = () => {
    const current = lstatSync(temporary, { bigint: true, throwIfNoEntry: false });
    return identity && current?.isFile() && current.dev === identity.dev && current.ino === identity.ino ? current : undefined;
  };
  const discard = () => {
    if (owned()) unlinkSync(temporary);
    identity = undefined;
  };
  try {
    try {
      identity = await handle.stat({ bigint: true });
      await handle.writeFile([header, ...entries].map(entry => JSON.stringify(entry)).join("\n") + "\n");
      await handle.sync();
      identity = await handle.stat({ bigint: true });
    } finally { await handle.close(); }
    if (!owned()) throw new Error("Fork staging file changed");
    const saved = SessionManager.open(temporary);
    verifyDetachedReset(prefix, saved.getBranch().slice(prefix.length), attempt ?? "");
    if (JSON.stringify(saved.getHeader()) !== JSON.stringify(header) || JSON.stringify(saved.getEntries()) !== JSON.stringify(entries)
      || JSON.stringify(saved.buildSessionContext()) !== projection) throw new Error("Pi could not verify the copied conversation");
    return {
      piSessionId: header.id, file, device: String(identity.dev), inode: String(identity.ino), boundary: forkBoundary(entries), discard,
      publish() {
        const current = owned();
        if (!current || !identity || current.ctimeNs !== identity.ctimeNs || current.size !== identity.size) throw new Error("Fork staging file changed");
        linkSync(temporary, file);
        syncDirSync(dirname(file));
      },
    };
  } catch (error) { discard(); throw error; }
}

const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const forkBoundary = (entries: readonly unknown[]) => `${entries.length}:${digest(entries)}`;

// Pi can reload extensions during provider auth. Carry only the automatic compaction
// veto across that reload, never the launch token, text or an acknowledgement.
const RELOAD_PREFLIGHT = Symbol.for("pi-agent-hub.fork-preflight");
export function initialForkDelivery(pi: ExtensionAPI, marker: string | undefined) {
  const shared = globalThis as typeof globalThis & { [RELOAD_PREFLIGHT]?: true };
  let preflight = Boolean(shared[RELOAD_PREFLIGHT]);
  delete shared[RELOAD_PREFLIGHT];
  if (!marker && !preflight) return;
  const [token, count, hash] = marker?.split(":") ?? [];
  const length = Number(count);
  let available = isForkUuid(token) && Number.isSafeInteger(length) && length >= 0 && marker === `${token}:${count}:${hash}`;
  let observing = false, inputSeen = false, started = false, firstTurn = false;
  let expected: string | undefined;
  const invalidate = () => { available = observing = false; };
  const guard = () => observing ? { cancel: true } : undefined;
  pi.on("session_before_tree", guard);
  pi.on("session_before_switch", guard);
  pi.on("session_before_fork", guard);
  pi.on("session_tree", invalidate);
  pi.on("session_shutdown", event => {
    invalidate();
    if (event.reason === "reload" && preflight) shared[RELOAD_PREFLIGHT] = true;
  });
  pi.on("input", event => {
    if (observing && !inputSeen && event.source === "extension") inputSeen = true;
    else { invalidate(); preflight = false; }
  });
  pi.on("before_agent_start", event => {
    // Pi checks automatic compaction immediately before this event. A later
    // response may compact normally, even before the socket receives its reply.
    preflight = false;
    if (!inputSeen || started || event.messageType !== "user" || event.prompt !== expected) invalidate();
    else started = firstTurn = true;
  });
  return {
    /** True once, in the turn this fork's own edited message starts. */
    claimFirstTurn() { const first = firstTurn; firstTurn = false; return first; },
    cancelCompaction: (reason: string) => reason === "manual" ? observing : preflight,
    bind(reason: string, branch: () => SessionEntry[]) {
      if (reason !== "startup") invalidate();
      if (!available) return;
      return async (key: string, text: string): Promise<ForkDelivery> => {
        if (!available || key !== token) return "saved-not-sent";
        available = false;
        const entries = branch();
        if (forkBoundary(entries.slice(0, length)) !== `${count}:${hash}` || entries.slice(length).some(entry =>
          entry.type !== "session_info" && entry.type !== "model_change" && entry.type !== "thinking_level_change")) return "saved-not-sent";
        const offset = entries.length;
        const boundary = forkBoundary(entries);
        const deadline = Date.now() + INTERACTION_TIMEOUT_MS - 500;
        expected = text;
        observing = preflight = true;
        try {
          pi.sendUserMessage(text, { expandPromptTemplates: false });
          // message_end runs BEFORE Pi persists. Only a fresh native branch can confirm it.
          while (observing && Date.now() < deadline) {
            await delay(25);
            if (!observing || !started) continue;
            const current = branch();
            const turns = current.slice(offset).filter(entry => entry.type === "message" && entry.message.role === "user");
            if (!turns.length) continue;
            if (turns.length === 1 && forkPromptText(turns[0]) === text && forkBoundary(current.slice(0, offset)) === boundary) return "accepted";
            break;
          }
        } catch {
          // The void call may already have dispatched. Never reflect an extension's error or retry.
          return "unconfirmed";
        } finally { observing = false; expected = undefined; }
        return "unconfirmed";
      };
    },
  };
}

type Prepare = Extract<InteractionRequest, { kind: "prepare-fork" }>;
export function forkPublisher(adapter: InteractionAdapter, currentBranch: () => string) {
  const path = registryPath(adapter.env);
  const pending = new Map<string, { publish(): Promise<void>; cancel(): void }>();
  function select(pick: ForkSelection) {
    if (!supportsHistoricalFork(adapter.forkVersion ?? "")) throw new Error(FORK_VERSION_ERROR);
    if (pick.branchId !== currentBranch()) throw new Error("Conversation branch changed");
    const branch = adapter.getBranch();
    const index = branch.findIndex(entry => isObject(entry) && entry.id === pick.entryId);
    if (index < 0 || forkPromptToken(branch[index]) !== pick.forkToken) throw new Error("The selected prompt changed");
    return branch.slice(0, index) as SessionEntry[];
  }
  async function prepare(request: Prepare): Promise<ForkPreparation> {
    const { forkSdk, forkManager } = adapter;
    if (!forkSdk || !forkManager) throw new Error(FORK_VERSION_ERROR);
    const { childId, submissionId, managedId, piSessionId, entryId } = request;
    const sourceFile = forkManager.getSessionFile();
    const sourceRow = async () => {
      const registry = await loadRegistry(path);
      const source = registry.sessions.find(row => row.id === managedId);
      if (!sourceFile || !source || source.pendingFork || source.kind === "subagent" || isWorktreeSession(source)
        || source.piSessionId !== piSessionId || source.sessionFile !== sourceFile || forkManager.getSessionFile() !== sourceFile
        || !lstatSync(sourceFile, { throwIfNoEntry: false })?.isFile()
        || realpathSync(effectiveSessionCwd(source)) !== realpathSync(forkManager.getCwd())) throw new Error("Fork source changed");
      return { source, child: registry.sessions.find(row => row.id === childId) };
    };
    const { source } = await sourceRow();
    const workspace = isMultiRepo(source) ? multiRepoWorkspaceDir(childId, adapter.env) : undefined;
    const cwd = workspace ?? source.cwd;
    const prefix = structuredClone(select(request));
    const fingerprint = digest([request.forkToken, prefix]);
    const reset = detachedReset(adapter.events, prefix, submissionId, fingerprint);
    const candidate = await stageHistoricalFork(forkSdk, forkManager, cwd, prefix, reset, submissionId);
    const { file, device, inode, boundary } = candidate;
    const handle = randomUUID();
    const cancel = () => { clearTimeout(timer); pending.delete(handle); candidate.discard(); };
    const timer = setTimeout(cancel, FORK_PREPARATION_MS);
    timer.unref();
    try {
      if (pending.size >= 4) throw new Error("Another fork is being prepared");
      if (currentBranch() !== request.branchId) throw new Error("Conversation branch changed");
      pending.set(handle, { cancel, async publish() {
        try {
          await withRegistryLock(async () => {
            const { source: latest, child } = await sourceRow();
            const origin = child?.forkOrigin;
            const reservation = child?.pendingFork;
            if (!child || !reservation || !origin || child.kind === "subagent" || isWorktreeSession(child) || child.pendingFork?.published
              || child.piSessionId || child.sessionFile || child.cwd !== latest.cwd || latest.cwd !== source.cwd
              || latest.status === "stopped" || latest.status === "error" || latest.tmuxSession !== source.tmuxSession
              || child.workspaceCwd !== workspace || latest.workspaceCwd !== source.workspaceCwd
              || !isDeepStrictEqual(source.additionalCwds, latest.additionalCwds) || !isDeepStrictEqual(child.additionalCwds, latest.additionalCwds)
              || origin.sourceId !== managedId || origin.sourcePiSessionId !== piSessionId || origin.entryId !== entryId || origin.submissionId !== submissionId
              || origin.piSessionId !== candidate.piSessionId || reservation.piSessionId !== candidate.piSessionId
              || reservation.file !== file || reservation.device !== device || reservation.inode !== inode) throw new Error("Fork reservation changed");
            if (digest([request.forkToken, select(request)]) !== fingerprint) throw new Error("Fork history changed");
            candidate.publish();
          }, path);
        } finally { cancel(); }
      } });
      return { handle, file, device, inode, boundary, piSessionId: candidate.piSessionId };
    } catch (error) { cancel(); throw error; }
  }
  return {
    select, prepare,
    async publish(handle: string) {
      const job = pending.get(handle);
      if (!job) throw new Error("Fork preparation expired");
      pending.delete(handle);
      await job.publish();
    },
    clear() { for (const job of pending.values()) job.cancel(); },
  };
}
