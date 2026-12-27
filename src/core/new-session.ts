import { compactPath } from "./folders.js";
import type { SessionInteractionState } from "./session-interaction.js";
import type { RuntimeSession } from "./types.js";

/** Where a session in which nothing was said will work; both surfaces show it in place of an empty conversation. */
export interface StartPlace { folders: string[]; branch?: string }

/** Neither side has written in this conversation, nothing ran since Pi started, and nothing is on its way. */
export const nothingSaid = (state: SessionInteractionState): boolean => state.messageDelivery === "idle" && !state.pending.length && !state.queued?.messages.length
  && !state.lastPrompt && !state.lastMessage && !state.previousMessage && !state.writing && state.eventAt === undefined;

/** Its folders, a worktree's as its repository. */
export const startFolders = (session: RuntimeSession): string[] => [session.cwd, ...(session.additionalCwds ?? [])]
  .map((cwd) => compactPath(session.worktrees?.find((item) => item.path === cwd)?.repoRoot ?? cwd));
