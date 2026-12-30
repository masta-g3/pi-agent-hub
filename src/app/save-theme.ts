import { errorMessage, withFileLock } from "../core/atomic-json.js";
import { setDashboardThemePreference, type DashboardFlag } from "../core/config.js";
import { publishThemeCommand, themeCommandPath } from "../core/theme-command.js";
import { configureManagedSessionStatusBar, type TmuxExec } from "../core/tmux.js";
import type { ManagedSession } from "../core/types.js";
import { readGlobalPiThemeSetting, restoreGlobalPiTheme, saveGlobalPiTheme, type DashboardThemeSelection } from "../tui/theme.js";

export function liveChromeTargets(sessions: ManagedSession[]): ManagedSession[] {
  return sessions.filter((session) => session.status !== "stopped" && session.status !== "error");
}

/**
 * The one save behind both theme pickers. Synced: Pi's global setting, then Hub's, then live sessions are asked to
 * follow and their status bars change. Not synced: Hub's own setting only. A rejection changed nothing. A string is a
 * note on a saved theme that running sessions could not be told about. Saves from any Hub process follow one another, so
 * Pi's setting, Hub's and the sessions never mix two choices.
 */
export function saveDashboardTheme(input: ThemeSave): Promise<string | undefined> {
  return withFileLock(themeCommandPath(input.env), () => saveLocked(input));
}

interface ThemeSave {
  setting: string;
  syncPi: boolean;
  /** On/off settings saved in the same write as Hub's theme. */
  flags?: Partial<Record<DashboardFlag, boolean>>;
  /** `setting` resolved for the current light or dark appearance. */
  selection: DashboardThemeSelection;
  sessions: ManagedSession[];
  /** Whether a session's status bar shows: a pin hides it, and only the dashboard knows its pins. */
  visible(tmuxSession: string): boolean | "keep";
  /** Runs once the theme is saved, before the sessions' status bars change. */
  saved?(): void | Promise<void>;
  env?: NodeJS.ProcessEnv;
  exec?: TmuxExec;
}

async function saveLocked(input: ThemeSave): Promise<string | undefined> {
  const { setting, syncPi, selection, env = process.env } = input;
  const before = syncPi ? await readGlobalPiThemeSetting(env) : undefined;
  if (syncPi) await saveGlobalPiTheme(setting, env);
  try {
    await setDashboardThemePreference({ syncPi, ...(syncPi ? {} : { theme: setting }) }, env, input.flags);
  } catch (error) {
    if (syncPi) await restoreGlobalPiTheme(before, env).catch((failed: unknown) => {
      throw new Error(`Hub's theme not saved: ${errorMessage(error)}; Pi's theme is now ${setting} and could not be put back: ${errorMessage(failed)}`);
    });
    throw error;
  }
  let note: string | undefined;
  if (syncPi) {
    try { await publishThemeCommand(setting, selection.name, env); }
    catch (error) { note = `running sessions keep their theme: ${errorMessage(error)}`; }
  }
  await input.saved?.();
  if (!syncPi || note) return note;
  for (const session of liveChromeTargets(input.sessions)) {
    // A session can end meanwhile; its bar is not worth failing a saved theme for.
    await configureManagedSessionStatusBar({
      name: session.tmuxSession, title: session.title, cwd: session.cwd, theme: selection.theme, visible: input.visible(session.tmuxSession),
    }, input.exec).catch(() => {});
  }
  return undefined;
}
