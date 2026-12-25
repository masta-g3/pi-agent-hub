import { constants } from "node:fs";
import { lstat, open, type FileHandle } from "node:fs/promises";
import { basename, dirname, isAbsolute, normalize } from "node:path";
import { conversationText } from "../core/conversation.js";
import type { ManagedSession, RuntimeSession } from "../core/types.js";

/** Bytes of a result file that are read; a longer answer is cut there and says so. */
export const RESULT_BYTES = 64 * 1024;

/** The last answer a helper saved. Its producer replaces the file after each successful run, so `at` tells which run. */
export interface HelperResult { text: string; at: number; shortened?: true }
type Helper = Pick<ManagedSession, "id" | "resultPath">;

/**
 * Opens the exact file this helper's own heartbeat or row names: `result.md`, a regular file with one name, never a
 * link, in the folder named after the helper. Anything else, and any failure, is no answer: a helper without one is an ordinary case.
 */
async function withResult<T>({ id, resultPath }: Helper, use: (file: FileHandle, info: { size: number; mtimeMs: number }) => Promise<T | undefined>): Promise<T | undefined> {
  if (!resultPath || !isAbsolute(resultPath) || normalize(resultPath) !== resultPath || basename(dirname(resultPath)) !== id || basename(resultPath) !== "result.md") return undefined;
  let file: FileHandle | undefined;
  try {
    const folder = async () => (await lstat(dirname(resultPath))).isDirectory();
    if (!await folder()) return undefined;
    file = await open(resultPath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = await file.stat();
    if (!info.isFile() || info.nlink !== 1) return undefined;
    // The path still leads, without a link, to the file that was opened: a folder swapped meanwhile is refused.
    const named = await lstat(resultPath);
    return named.dev === info.dev && named.ino === info.ino && await folder() ? await use(file, info) : undefined;
  } catch { return undefined; } finally { await file?.close(); }
}

/** When the helper last saved an answer, without reading it. */
export const helperResultTime = (helper: Helper): Promise<number | undefined> => withResult(helper, async (_file, { size, mtimeMs }) => size ? mtimeMs : undefined);

/**
 * Read only for the helper someone opened or selected; the text never enters a snapshot, heartbeat or the registry.
 * `held` is the answer the reader has: a file not saved again since is not read again.
 */
export const readHelperResult = (helper: Helper, held?: HelperResult): Promise<HelperResult | undefined> => withResult(helper, async (file, { size, mtimeMs }) => {
  if (held?.at === mtimeMs) return held;
  const bytes = Buffer.alloc(Math.min(size, RESULT_BYTES));
  let end = 0;
  while (end < bytes.length) {
    const { bytesRead } = await file.read(bytes, end, bytes.length - end, end);
    if (!bytesRead) break;
    end += bytesRead;
  }
  // The decoder holds back a character the cut split.
  const text = conversationText(new TextDecoder().decode(bytes.subarray(0, end), { stream: true })).trim();
  return text ? { text, at: mtimeMs, ...(size > RESULT_BYTES ? { shortened: true as const } : {}) } : undefined;
});

/** The saved answer ends the helper's work: it finished, and saved this in its last run. Otherwise it is only the last one saved. */
export const isFinalAnswer = ({ ended, lastRun }: Pick<RuntimeSession, "ended" | "lastRun">, savedAt: number): boolean =>
  ended?.how === "finished" && lastRun !== undefined && savedAt >= lastRun.since;
