import { errorMessage, loadStore, updateStore, type JsonStore } from "../core/atomic-json.js";
import { projectColorsPath } from "../core/paths.js";

/** The tile colors in `web/app.css`, by slot. */
export const PROJECT_SLOTS = 10;
const MAX_PROJECTS = 200;

/** Project name to slot, oldest first. */
type Slots = [name: string, slot: number][];
interface ProjectColorsFile { version: 1; projects: Slots }

/** Whose color to keep: every project shown, those with a session outside Archived first; `current` counts just these. */
export interface ShownProjects { names: string[]; current: string[] }

/**
 * Every shown project with its slot. A saved slot never changes; a new project takes the one the current projects use
 * least, then the one saved least, then the lowest. Past the limit the oldest names not shown go.
 */
export function assignProjectSlots(saved: Slots, { names, current }: ShownProjects): Slots {
  const slots = new Map(saved);
  const counted = new Set(current);
  for (const name of names) {
    if (slots.has(name)) continue;
    const used = Array.from({ length: PROJECT_SLOTS }, (_, slot) => ({ slot, current: 0, saved: 0 }));
    for (const [other, slot] of slots) { used[slot]!.saved += 1; if (counted.has(other)) used[slot]!.current += 1; }
    slots.set(name, used.sort((a, b) => a.current - b.current || a.saved - b.saved || a.slot - b.slot)[0]!.slot);
  }
  const shown = new Set(names);
  for (const name of [...slots.keys()].filter((key) => !shown.has(key)).slice(0, Math.max(0, slots.size - MAX_PROJECTS))) slots.delete(name);
  return [...slots];
}

function store(env: NodeJS.ProcessEnv): JsonStore<ProjectColorsFile> {
  return {
    path: projectColorsPath(env),
    empty: () => ({ version: 1, projects: [] }),
    parse(value) {
      if (value?.version !== 1 || !Array.isArray(value.projects) || value.projects.some((entry) => !Array.isArray(entry) || typeof entry[0] !== "string"
        || !Number.isInteger(entry[1]) || entry[1] < 0 || entry[1] >= PROJECT_SLOTS)) throw new Error("Invalid project colors");
      return value;
    },
    snapshot: JSON.stringify,
  };
}

/** The saved project colors. A file that cannot be read or written is reported once, and the slots then live in memory. */
export async function startProjectColors(options: { env?: NodeJS.ProcessEnv; report?: (message: string) => void } = {}) {
  const file = store(options.env ?? process.env);
  let slots: ReadonlyMap<string, number> = new Map();
  let reported: string | undefined;
  let running: Promise<boolean> | undefined;
  const failed = (error: unknown) => {
    const message = errorMessage(error);
    if (message !== reported) { reported = message; options.report?.(message); }
  };
  try { slots = new Map((await loadStore(file)).projects); } catch (error) { failed(error); }

  const assign = async (shown: ShownProjects): Promise<boolean> => {
    try {
      // Another server may have saved since: its slots stay, then the ones only this process knows.
      const saved = await updateStore(file, ({ projects }) => ({ version: 1 as const, projects: assignProjectSlots([...new Map([...slots, ...projects])], shown) }));
      slots = new Map(saved.projects);
      reported = undefined;
    } catch (error) {
      failed(error);
      slots = new Map(assignProjectSlots([...slots], shown));
    }
    return true;
  };
  return {
    slot: (name: string) => slots.get(name),
    /** Gives each project without one a slot; writes only then. Resolves with whether a slot was given. */
    async observe(shown: ShownProjects): Promise<boolean> {
      while (running) await running;
      if (shown.names.every((name) => slots.has(name))) return false;
      return running = assign(shown).finally(() => { running = undefined; });
    },
  };
}
