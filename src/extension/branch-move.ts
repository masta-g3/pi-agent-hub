import { setTimeout as delay } from "node:timers/promises";
import { isObject } from "../core/atomic-json.js";
import { forkPromptText, promptVersions, validForkText, versionEnd } from "../core/conversation.js";
import { INTERACTION_TIMEOUT_MS, type ForkSelection, type InteractionRequest, type MoveResult } from "../core/session-interaction.js";
import type { InteractionAdapter } from "./session-interaction.js";

/**
 * An entry without content. Pi opens a conversation at its last written entry, so a branch Hub shows gets one when it
 * is not the last written. It also keeps an unanswered prompt reachable: a move to a prompt itself lands before it.
 */
export const BRANCH_MARK = "pi-agent-hub-branch";
/** Pi runs an extension command at once; one not started by then is called off, well inside the client's timeout. */
const CLAIM_MS = 1_500;
/** What Pi and extensions may write between a move and the edit; none of it is a turn. */
const METADATA = ["custom", "label", "session_info", "model_change", "thinking_level_change"];

export type PiTree = { navigateTree(entryId: string): Promise<{ cancelled: boolean }> };
export type MoveRequest = Extract<InteractionRequest, { kind: "edit-here" | "show-version" }>;
type Entry = { id: string; parentId: string | null; type: string; message?: { role?: string } };

/** Text as Pi's editor keeps it. */
export const editorText = (text: string) => text.replace(/\r\n?/gu, "\n").replace(/\t/gu, "    ");
const isPrompt = (entry: Entry | undefined) => entry?.type === "message" && entry.message?.role === "user";

/**
 * Moves the live conversation to another branch of Pi's session tree: to before a prompt, whose edit is then sent, or
 * to another version of a prompt. Pi moves only from a command handler, so `adapter.inTree` runs the move in one.
 */
export function branchMover(adapter: InteractionAdapter, bridge: {
  check(): void;
  branchId(): string;
  /** Throws unless the live branch still holds this exact prompt. */
  select(pick: ForkSelection): unknown;
  questionOpen(): boolean;
}) {
  let moving = false;
  const branch = () => adapter.getBranch() as Entry[];
  const entries = () => adapter.getEntries!() as Entry[];

  /** The bare fact: the page adds what helps, which differs for an edit and a version switch. */
  function refusal(): string | undefined {
    return moving ? "Hub is moving this conversation" : busy();
  }
  function busy(): string | undefined {
    if (bridge.questionOpen()) return "The agent has an open question";
    if (adapter.compacting()) return "Agent is compacting";
    if (!adapter.isIdle()) return "Agent is working";
    if (adapter.hasPendingMessages()) return "Messages are waiting in Pi";
  }

  /** The entry Pi has to move to, and the one that is last afterwards. */
  function destination(request: MoveRequest): { go: string; last: string | null } {
    if (request.kind === "edit-here") {
      bridge.select(request);
      if (!validForkText(request.text)) throw new Error("The edit cannot be sent");
      return { go: request.entryId, last: branch().find((entry) => entry.id === request.entryId)!.parentId };
    }
    if (request.branchId !== bridge.branchId()) throw new Error("Conversation branch changed");
    const offered = [...promptVersions(entries(), branch()).values()].some(({ previous, next }) => [previous, next].includes(request.entryId));
    const end = offered && versionEnd(entries(), request.entryId);
    if (!end) throw new Error("The selected prompt changed");
    return { go: end, last: end };
  }

  /** Nothing but metadata follows `last` on the live branch. */
  function arrived(last: string | null): boolean {
    const live = branch();
    const at = last === null ? -1 : live.findIndex((entry) => entry.id === last);
    return (last === null || at >= 0) && live.slice(at + 1).every((entry) => METADATA.includes(entry.type) || entry.message?.role === "system");
  }

  const keepAfterRestart = () => { if (entries().at(-1)?.id !== branch().at(-1)?.id) adapter.markBranch!(); };

  /** Pi puts a prompt it moves to in an empty editor; the reader edits it in Hub. Only that text is taken out. */
  async function go(tree: PiTree, entryId: string): Promise<boolean> {
    const editor = adapter.getEditorText();
    const prompt = forkPromptText(entries().find((entry) => entry.id === entryId));
    const { cancelled } = await tree.navigateTree(entryId);
    if (!cancelled && prompt !== undefined && !editor.trim() && adapter.getEditorText() === editorText(prompt)) adapter.setEditorText(editor);
    return !cancelled;
  }

  async function run(tree: PiTree, request: MoveRequest, deadline: number): Promise<MoveResult> {
    const { go: target, last } = destination(request);
    if (isPrompt(branch().at(-1)) || branch().at(-1)?.type === "custom_message") adapter.markBranch!();
    const back = branch().at(-1)!.id;
    if (!await go(tree, target)) throw new Error("Another extension stopped the move");
    bridge.check();
    if (!adapter.isIdle() || !arrived(last)) throw new Error(`Another message started first.${request.kind === "edit-here" ? " Your edit was not sent." : ""}`);
    if (request.kind === "show-version") { keepAfterRestart(); return { delivery: "accepted" }; }

    const generation = bridge.branchId();
    const before = branch();
    try { adapter.sendUserMessage(request.text, { expandPromptTemplates: false }); }
    catch {
      await go(tree, back);
      keepAfterRestart();
      throw new Error("Pi did not take the edit");
    }
    // From here no outcome is a refusal, also when the conversation can no longer be read.
    try {
      while (Date.now() < deadline) {
        bridge.check();
        if (bridge.branchId() !== generation) break;
        const live = branch();
        const prompts = live.slice(before.length).filter(isPrompt);
        if (prompts.length) {
          if (prompts.length === 1 && forkPromptText(prompts[0]) === request.text && live[before.length - 1]?.id === before.at(-1)?.id) return { delivery: "accepted" };
          break;
        }
        await delay(25);
      }
    } catch { /* unconfirmed */ }
    return { delivery: "unconfirmed" };
  }

  return {
    refusal,
    /** Until Pi has recorded the edit too: it checks a message before it takes it, and another could overtake it. */
    moving: () => moving,
    async move(request: MoveRequest): Promise<MoveResult> {
      const refused = (error: unknown): MoveResult => ({ delivery: "refused", reason: error instanceof Error ? error.message.slice(0, 500) : "The conversation could not be moved" });
      try {
        const reason = refusal();
        if (reason) throw new Error(reason);
        destination(request);
      } catch (error) { return refused(error); }
      moving = true;
      const deadline = Date.now() + INTERACTION_TIMEOUT_MS - 500;
      // Off once the move started or was called off: a command Pi runs later moves nothing.
      let open = true;
      let timer: NodeJS.Timeout | undefined;
      try {
        return await new Promise<MoveResult>((resolve, reject) => {
          timer = setTimeout(() => reject(new Error("Pi did not start the move; try again")), CLAIM_MS);
          adapter.inTree!(async (tree) => {
            if (!open) return;
            open = false;
            clearTimeout(timer);
            try {
              bridge.check();
              const reason = busy();
              if (reason) throw new Error(reason);
              resolve(await run(tree, request, deadline));
            } catch (error) { reject(error); }
          });
        });
      } catch (error) { return refused(error); }
      finally { open = moving = false; clearTimeout(timer); }
    },
  };
}
