import { errorMessage } from "../core/atomic-json.js";
import type { SessionsController } from "./controller.js";

export interface RefreshLoopHandle {
  refresh(): Promise<void>;
  stop(): Promise<void>;
}

export function startRefreshLoop(
  controller: SessionsController,
  tui: { requestRender(): void },
  afterRefresh?: (snapshot: ReturnType<SessionsController["snapshot"]>) => void | Promise<void>,
  /** Receives each failed tick's message (a thrown refresh or a failed tmux query), and `undefined` after a clean tick. */
  reportFailure?: (message: string | undefined) => void,
  /** False when the caller has just refreshed: the first tick then waits one interval. */
  immediate = true,
): RefreshLoopHandle {
  let inFlight: Promise<void> | undefined;

  const tick = async () => {
    try {
      await controller.refresh();
      await afterRefresh?.(controller.snapshot());
    } catch (error) {
      reportFailure?.(errorMessage(error));
      throw error;
    }
    // A failed tmux query keeps every row as it was, so it is reported here rather than shown on the rows.
    reportFailure?.(controller.observationFailure);
    tui.requestRender();
  };

  const runTick = (): Promise<void> => {
    if (inFlight) return inFlight;
    inFlight = tick().finally(() => { inFlight = undefined; });
    return inFlight;
  };
  const runPeriodicTick = () => { void runTick().catch(() => { tui.requestRender(); }); };

  const timer = setInterval(runPeriodicTick, 1_000);
  if (immediate) runPeriodicTick();
  return {
    refresh: runTick,
    async stop() {
      clearInterval(timer);
      await inFlight?.catch(() => {});
    },
  };
}

export interface RegistryMutatorDeps {
  pause(): Promise<void>;
  /** `refreshed` is true only when the post-action refresh completed, so the restarted loop need not tick at once. */
  resume(refreshed: boolean): void;
  /** Must report the refresh's health as a loop tick does, since a completed one replaces the loop's first tick. */
  refresh(): Promise<void>;
  render(): void;
}

export function createRegistryMutator(deps: RegistryMutatorDeps): <T>(action: () => Promise<T>) => Promise<T> {
  let queue: Promise<unknown> = Promise.resolve();
  return <T>(action: () => Promise<T>) => {
    const run = async () => {
      let refreshed = false;
      try {
        await deps.pause();
        const result = await action();
        await deps.refresh();
        refreshed = true;
        deps.render();
        return result;
      } finally {
        deps.resume(refreshed);
      }
    };
    const result = queue.then(run, run);
    queue = result.catch(() => {});
    return result;
  };
}

/** A lifecycle result stands even when the refresh after it fails: that refresh is bookkeeping, and a false rejection invites a duplicate. */
export function lifecycleWrite<T>(mutate: ReturnType<typeof createRegistryMutator>, action: () => Promise<T>): Promise<T> {
  let done = false;
  let result: T;
  return mutate(async () => { result = await action(); done = true; return result; })
    .catch((error: unknown) => { if (done) return result; throw error; });
}
