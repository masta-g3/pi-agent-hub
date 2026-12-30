import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { isObject, loadStore, updateStore, type JsonStore } from "./atomic-json.js";
import { validateDashboardShortcuts, type DashboardShortcut } from "./dashboard-shortcuts.js";
import { DEFAULT_STALL_MINUTES, type StallMinutes } from "./run-view.js";
import { RUN_STEP_MAX } from "./heartbeat.js";
import { sessionsStateDir } from "./paths.js";

export interface SessionsConfig {
  version: 1;
  skills?: {
    poolDirs?: string[];
  };
  mcp?: {
    catalogPath?: string;
  };
  session?: {
    prelude?: string;
    worktreeDefault?: boolean;
  };
  dashboard?: {
    themeSync?: boolean;
    theme?: string;
    shortcuts?: DashboardShortcut[];
    attentionBell?: boolean;
    attentionNotify?: boolean;
    followDefault?: boolean;
    siteLinks?: boolean;
    webAutostart?: boolean;
    webModelIcons?: boolean;
    webProjectColors?: boolean;
    /** Minutes an orchestrated ticket may stay in one step before its row reads as stalled, by step short. */
    stallMinutes?: Record<string, number>;
  };
}

/** Dashboard on/off settings, each with its value when the config does not set it. */
const DASHBOARD_FLAGS = { attentionBell: false, attentionNotify: false, followDefault: false, siteLinks: false, webAutostart: false, webModelIcons: false, webProjectColors: true };
export type DashboardFlag = keyof typeof DASHBOARD_FLAGS;

export interface DashboardThemePreference {
  syncPi: boolean;
  theme?: string;
}

export function configPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(sessionsStateDir(env), "config.json");
}

export async function loadSessionsConfig(env: NodeJS.ProcessEnv = process.env): Promise<SessionsConfig> {
  return loadStore(sessionsConfigStore(env));
}

export async function updateSessionsConfig(
  mutate: (config: SessionsConfig) => SessionsConfig | void | Promise<SessionsConfig | void>,
  env: NodeJS.ProcessEnv = process.env,
): Promise<SessionsConfig> {
  return updateStore(sessionsConfigStore(env), mutate);
}

export async function effectiveSkillPoolDirs(env: NodeJS.ProcessEnv = process.env): Promise<string[]> {
  const config = await loadSessionsConfig(env);
  const dirs = config.skills?.poolDirs?.filter((dir) => dir.trim());
  return (dirs?.length ? dirs : [join(sessionsStateDir(env), "skills", "pool")]).map((dir) => expandPath(dir));
}

export async function effectiveMcpCatalogPath(env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const config = await loadSessionsConfig(env);
  return expandPath(config.mcp?.catalogPath || join(sessionsStateDir(env), "mcp.json"));
}

export async function effectiveSessionPrelude(env: NodeJS.ProcessEnv = process.env): Promise<string | undefined> {
  const prelude = (await loadSessionsConfig(env)).session?.prelude?.trim();
  return prelude || undefined;
}

export async function effectiveWorktreeDefault(env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  return (await loadSessionsConfig(env)).session?.worktreeDefault ?? false;
}

export async function effectiveDashboardThemePreference(env: NodeJS.ProcessEnv = process.env): Promise<DashboardThemePreference> {
  const dashboard = (await loadSessionsConfig(env)).dashboard;
  const syncPi = dashboard?.themeSync ?? true;
  const theme = dashboard?.theme?.trim();
  return { syncPi, ...(theme ? { theme } : {}) };
}

export async function effectiveDashboardShortcuts(env: NodeJS.ProcessEnv = process.env): Promise<DashboardShortcut[]> {
  return validateDashboardShortcuts((await loadSessionsConfig(env)).dashboard?.shortcuts);
}

export async function dashboardFlag(key: DashboardFlag, env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  return (await loadSessionsConfig(env)).dashboard?.[key] ?? DASHBOARD_FLAGS[key];
}

export async function setDashboardFlag(key: DashboardFlag, enabled: boolean, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  await setDashboardFlags({ [key]: enabled }, env);
}

export async function setDashboardFlags(flags: Partial<Record<DashboardFlag, boolean>>, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  await updateSessionsConfig((config) => ({ ...config, dashboard: { ...config.dashboard, ...flags } }), env);
}

/** The default stall limits with the configured overrides applied. */
export async function effectiveStallMinutes(env: NodeJS.ProcessEnv = process.env): Promise<StallMinutes> {
  return { ...DEFAULT_STALL_MINUTES, ...(await loadSessionsConfig(env)).dashboard?.stallMinutes };
}

export async function setSkillPoolDirs(poolDirs: string[], env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const cleaned = poolDirs.map((dir) => dir.trim()).filter(Boolean);
  if (!cleaned.length) throw new Error("skill pool dir cannot be blank");
  await updateSessionsConfig((config) => ({ ...config, skills: { ...config.skills, poolDirs: cleaned } }), env);
}

export async function setSessionPrelude(prelude: string, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const trimmed = prelude.trim();
  if (!trimmed) throw new Error("session-prelude cannot be blank");
  await updateSessionsConfig((config) => ({ ...config, session: { ...config.session, prelude: trimmed } }), env);
}

type SessionConfigKey = keyof NonNullable<SessionsConfig["session"]>;

function withoutSessionProperty(config: SessionsConfig, key: SessionConfigKey): SessionsConfig {
  const next: SessionsConfig = { ...config, session: config.session ? { ...config.session } : undefined };
  if (next.session) {
    delete next.session[key];
    if (!Object.keys(next.session).length) delete next.session;
  }
  return next;
}

export async function unsetSessionPrelude(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  await updateSessionsConfig((config) => withoutSessionProperty(config, "prelude"), env);
}

export async function setWorktreeDefault(enabled: boolean, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  await updateSessionsConfig((config) => ({ ...config, session: { ...config.session, worktreeDefault: enabled } }), env);
}

export async function unsetWorktreeDefault(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  await updateSessionsConfig((config) => withoutSessionProperty(config, "worktreeDefault"), env);
}

/** `flags` are saved in the same write. */
export async function setDashboardThemePreference(preference: DashboardThemePreference, env: NodeJS.ProcessEnv = process.env, flags: Partial<Record<DashboardFlag, boolean>> = {}): Promise<void> {
  const theme = preference.theme?.trim();
  if (!preference.syncPi && !theme) throw new Error("dashboard theme cannot be blank");
  await updateSessionsConfig((config) => {
    const dashboard = { ...config.dashboard, ...flags } as NonNullable<SessionsConfig["dashboard"]> & { themeSessionId?: unknown };
    delete dashboard.themeSessionId;
    dashboard.themeSync = preference.syncPi;
    if (preference.syncPi) delete dashboard.theme;
    else dashboard.theme = theme;
    return { ...config, dashboard };
  }, env);
}

function sessionsConfigStore(env: NodeJS.ProcessEnv): JsonStore<SessionsConfig> {
  return {
    path: configPath(env),
    empty: () => ({ version: 1 }),
    parse(config) {
      validateConfig(config);
      return config;
    },
    snapshot: JSON.stringify,
  };
}

function validateConfig(config: SessionsConfig): void {
  if (config.version !== 1) throw new Error("Invalid pi-agent-hub config version");
  if (config.skills?.poolDirs && !Array.isArray(config.skills.poolDirs)) throw new Error("Invalid skills.poolDirs in pi-agent-hub config");
  if (config.skills?.poolDirs?.some((dir) => typeof dir !== "string")) throw new Error("Invalid skills.poolDirs in pi-agent-hub config");
  if (config.mcp?.catalogPath !== undefined && typeof config.mcp.catalogPath !== "string") throw new Error("Invalid mcp.catalogPath in pi-agent-hub config");
  if (config.session !== undefined && !isObject(config.session)) throw new Error("Invalid session config in pi-agent-hub config");
  if (config.session?.prelude !== undefined && typeof config.session.prelude !== "string") throw new Error("Invalid session.prelude in pi-agent-hub config");
  if (config.session?.worktreeDefault !== undefined && typeof config.session.worktreeDefault !== "boolean") throw new Error("Invalid session.worktreeDefault in pi-agent-hub config");
  if (config.dashboard !== undefined && !isObject(config.dashboard)) throw new Error("Invalid dashboard config in pi-agent-hub config");
  if (config.dashboard?.themeSync !== undefined && typeof config.dashboard.themeSync !== "boolean") throw new Error("Invalid dashboard.themeSync in pi-agent-hub config");
  if (config.dashboard?.theme !== undefined && typeof config.dashboard.theme !== "string") throw new Error("Invalid dashboard.theme in pi-agent-hub config");
  for (const key of Object.keys(DASHBOARD_FLAGS) as DashboardFlag[]) {
    if (config.dashboard?.[key] !== undefined && typeof config.dashboard[key] !== "boolean") throw new Error(`Invalid dashboard.${key} in pi-agent-hub config`);
  }
  const stall = config.dashboard?.stallMinutes;
  if (stall !== undefined && (!isObject(stall) || Object.entries(stall).some(([step, minutes]) => !step.trim() || [...step].length > RUN_STEP_MAX || !Number.isInteger(minutes) || (minutes as number) <= 0))) {
    throw new Error(`Invalid dashboard.stallMinutes in pi-agent-hub config: use a step short of 1–${RUN_STEP_MAX} characters, such as RV, and whole minutes above 0`);
  }
  validateDashboardShortcuts(config.dashboard?.shortcuts);
}

function expandPath(path: string): string {
  const expanded = path === "~" ? homedir() : path.startsWith("~/") ? join(homedir(), path.slice(2)) : path;
  return isAbsolute(expanded) ? expanded : resolve(expanded);
}
