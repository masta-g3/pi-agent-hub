import { createHash } from "node:crypto";
import { colorToHex, colorToOklch, colorToRgb, oklchColor, parseColor, rgbColor } from "@earendil-works/pi-tui";
import { saveDashboardTheme } from "../app/save-theme.js";
import { dashboardFlag, effectiveDashboardThemePreference, setDashboardFlags } from "../core/config.js";
import type { TmuxExec } from "../core/tmux.js";
import type { ManagedSession } from "../core/types.js";
import { createThemeDialog } from "../tui/theme-dialog.js";
import {
  dashboardThemeForSetting, dashboardThemeSetting, readDashboardAppearance, hexRgb, loadGlobalThemeCatalog, luminance, mixRgb, parseAutomaticTheme, readThemeJson, resolveThemeName, rgbHex,
  type DashboardThemeCatalog, type PiThemeFile, type Rgb, type TerminalAppearance,
} from "../tui/theme.js";

/** The page's colour tokens from one Pi theme, each already readable on the surfaces it is drawn on. */
export interface WebPalette { scheme: "light" | "dark"; tokens: Record<string, string> }
/** The stylesheet `/theme.css` serves, and the key the snapshot carries so an open page notices a change. */
export interface WebThemeSheet { css: string; key: string }
/** What the page's theme picker shows: the terminal picker's choices. A theme without `marks` leaves the page its own colours. */
/** The picker's two switches for the web's lists, saved for every device. */
export interface WebMarks { projectColors: boolean; modelIcons: boolean }
/** What one save changes: a theme with its sync choice, switches, or both. */
export type WebThemeChange = Partial<WebMarks> & ({ setting: string; syncPi: boolean } | { setting?: undefined; syncPi?: undefined });
export interface WebThemeChoices extends WebMarks {
  themes: { name: string; marks?: string[] }[];
  setting: string;
  syncPi: boolean;
  /** The two sides Automatic starts with. */
  pair: { lightTheme: string; darkTheme: string };
}
export interface WebThemeSource {
  current(): WebThemeSheet;
  marks(): WebMarks;
  choices(): Promise<WebThemeChoices>;
  /** The sheet of a theme or an automatic pair, or nothing when one is not installed. Writes nothing. */
  preview(setting: string): Promise<WebThemeSheet | undefined>;
  /**
   * Saves as the terminal picker does; `current()` and `marks()` are the saved ones afterwards. Switches alone check no
   * theme and leave Pi as it is. Resolves with a note on a saved theme.
   */
  save(change: WebThemeChange, sessions: ManagedSession[], exec?: TmuxExec): Promise<string | undefined>;
  stop(): void;
}

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];
const TEXT_RATIO = 4.5;
const EDGE_RATIO = 3;
/** Two surfaces read as separate steps from here. */
const SURFACE_STEP = 1.05;

function contrast(a: Rgb, b: Rgb): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high! + 0.05) / (low! + 0.05);
}

/** `ink` moved toward `toward` in 5% steps until it reads at `ratio` on every surface; `toward` itself when it never does. */
function lift(ink: Rgb, toward: Rgb, surfaces: Rgb[], ratio: number): Rgb {
  for (let step = 0; step < 20; step += 1) {
    const color = mixRgb(ink, toward, step * 0.05);
    if (surfaces.every((surface) => contrast(color, surface) >= ratio)) return color;
  }
  return toward;
}

/** `surface` when it stands apart from `from`; else `from` moved toward the text until it does. */
function apart(surface: Rgb, from: Rgb, text: Rgb, start: number): Rgb {
  if (contrast(surface, from) >= SURFACE_STEP) return surface;
  for (let amount = start; amount < 0.3; amount += 0.02) {
    const next = mixRgb(from, text, amount);
    if (contrast(next, from) >= SURFACE_STEP) return next;
  }
  return mixRgb(from, text, 0.3);
}

const brightness = (color: Rgb, factor: number) => color.map((value) => Math.min(255, Math.round(value * factor))) as Rgb;

/**
 * The web palette of a Pi theme, or nothing when the theme lacks a colour the page needs, holds a value Pi's colour
 * parser rejects, or cannot be made readable. A palette is never a mix of themed and built-in tokens.
 */
export function webTheme(file: PiThemeFile): WebPalette | undefined {
  const vars = file.vars ?? {};
  const colors = file.colors ?? {};
  let rejected = false;
  /** A theme value as a colour: through its variables, in any notation Pi accepts. Empty is Pi's "terminal default": unset. */
  const color = (raw: string | number | undefined): Rgb | undefined => {
    let value = raw;
    for (let links = 0; links < 8 && typeof value === "string" && Object.hasOwn(vars, value); links += 1) value = vars[value];
    if (value === undefined || value === "") return undefined;
    let hex: string;
    try { hex = colorToHex(parseColor(value)); } catch { rejected = true; return undefined; }
    const rgb = hexRgb(hex);
    if (!rgb) rejected = true;
    return rgb;
  };

  // Surfaces: Pi's HTML export colours, which Pi itself derives from the user message background when a theme omits them.
  const base = color(colors.userMessageBg);
  const derived = base && (luminance(base) > 0.5 ? { page: brightness(base, 0.96), band: base } : { page: brightness(base, 0.7), band: brightness(base, 0.85) });
  const page = color(file.export?.pageBg) ?? derived?.page;
  const [accentIn, border, successIn, warningIn, errorIn, mutedIn] = [colors.accent, colors.border, colors.success, colors.warning, colors.error, colors.muted].map(color);
  const [addedIn, removedIn] = [color(colors.toolDiffAdded) ?? successIn, color(colors.toolDiffRemoved) ?? errorIn];
  if (rejected || !page || !accentIn || !border || !successIn || !warningIn || !errorIn || !mutedIn || !addedIn || !removedIn) return undefined;

  // The pole is the end of the scale the text sits at: it names the scheme and is where a weak text colour moves.
  const pole = contrast(WHITE, page) >= contrast(BLACK, page) ? WHITE : BLACK;
  const scheme = pole === WHITE ? "dark" : "light";
  const firstText = lift(color(colors.text) ?? color(colors.userMessageText) ?? (Object.hasOwn(vars, "text") ? color("text") : undefined) ?? pole, pole, [page], 7);
  const band = apart(color(file.export?.cardBg) ?? derived?.band ?? page, page, firstText, 0.06);
  const plate = apart(color(colors.toolPendingBg) ?? color(colors.selectedBg) ?? band, band, firstText, 0.08);
  if (rejected) return undefined;
  // Keep the old recessed contrast reference so removing the readout surface doesn't change any theme's inks.
  const deepest = [page, band, plate].reduce((low, next) => luminance(next) < luminance(low) ? next : low);
  const recessed = mixRgb(deepest, BLACK, scheme === "dark" ? 0.35 : 0.06);
  const surfaces = [page, band, plate, recessed];
  const text = lift(firstText, pole, surfaces, TEXT_RATIO);
  const muted = lift(mutedIn, text, surfaces, TEXT_RATIO);
  const readable = (ink: Rgb) => surfaces.every((surface) => contrast(ink, surface) >= TEXT_RATIO);
  // Find the nearest readable lightness. Pi's OKLCH conversion reduces chroma only as needed to fit sRGB.
  const ink = (given: Rgb): Rgb => {
    if (readable(given)) return given;
    const { l, c, h } = colorToOklch(rgbColor(...given));
    let faint = l, strong = scheme === "dark" ? 1 : 0;
    let best = pole;
    for (let step = 0; step < 12; step += 1) {
      const mid = (faint + strong) / 2;
      const { r, g, b } = colorToRgb(oklchColor(mid, c, h));
      const candidate: Rgb = [r, g, b];
      if (readable(candidate)) { strong = mid; best = candidate; }
      else faint = mid;
    }
    return best;
  };
  const accent = ink(accentIn), success = ink(successIn), warning = ink(warningIn), error = ink(errorIn), added = ink(addedIn), removed = ink(removedIn);
  const edge = lift(border, text, [page, band, plate], EDGE_RATIO);
  const onAccent = contrast(page, accent) >= contrast(text, accent) ? page : text;

  const reads = [text, muted, accent, success, warning, error, added, removed].every(readable)
    && [page, band, plate].every((surface) => contrast(edge, surface) >= EDGE_RATIO)
    && contrast(onAccent, accent) >= TEXT_RATIO;
  if (!reads) return undefined;
  const hex = rgbHex;
  return {
    scheme,
    tokens: {
      "--page": hex(page), "--band": hex(band), "--plate": hex(plate),
      "--text": hex(text), "--muted": hex(muted), "--rule": hex(mixRgb(border, page, 0.5)), "--edge": hex(edge),
      "--accent": hex(accent), "--on-accent": hex(onAccent), "--success": hex(success), "--warning": hex(warning), "--error": hex(error),
      "--diff-add": hex(added), "--diff-del": hex(removed),
      "--shadow": scheme === "dark" ? "rgb(0 0 0 / 0.45)" : "rgb(0 0 0 / 0.18)",
    },
  };
}

/** The small colour marks that stand for a theme in the picker. */
export const themeMarks = ({ tokens }: WebPalette): string[] => ["--page", "--accent", "--success", "--warning", "--error"].map((name) => tokens[name]!);

const NO_THEME: WebThemeSheet = { css: "", key: "none" };

/** The page's own colours in `web/app.css`, for a document that cannot load that file. */
export const PAGE_PALETTES: { light: WebPalette; dark: WebPalette } = {
  light: { scheme: "light", tokens: {
    "--page": "#ececea", "--band": "#e4e4e0", "--plate": "#dbdbd6", "--text": "#1c1c1a", "--muted": "#5a5a55", "--rule": "#d3d3cd", "--edge": "#76766f",
    "--accent": "#225e66", "--on-accent": "#ffffff", "--success": "#2f6a1e", "--warning": "#7d4f00", "--error": "#a2372e", "--shadow": "rgb(0 0 0 / 0.18)",
  } },
  dark: { scheme: "dark", tokens: {
    "--page": "#1b1c1f", "--band": "#232428", "--plate": "#2d2e34", "--text": "#e4e4df", "--muted": "#a2a29b", "--rule": "#34353b", "--edge": "#76777f",
    "--accent": "#74b6bc", "--on-accent": "#0f2225", "--success": "#8fc86c", "--warning": "#e6b45c", "--error": "#f08274", "--shadow": "rgb(0 0 0 / 0.45)",
  } },
};

/**
 * The stylesheet for a fixed theme (one rule, whatever the device's setting) or for an automatic pair (each under
 * its own `prefers-color-scheme`). Without a palette the sheet is empty and the page keeps its own.
 */
export function webThemeSheet(palettes: { fixed?: WebPalette; light?: WebPalette; dark?: WebPalette }): WebThemeSheet {
  const rule = (palette: WebPalette) => `:root { color-scheme: ${palette.scheme}; ${Object.entries(palette.tokens).map(([name, value]) => `${name}: ${value};`).join(" ")} }`;
  const scoped = (scheme: "light" | "dark", palette: WebPalette | undefined) => palette && `@media (prefers-color-scheme: ${scheme}) { ${rule(palette)} }`;
  const body = palettes.fixed ? rule(palettes.fixed) : [scoped("dark", palettes.dark), scoped("light", palettes.light)].filter(Boolean).join("\n");
  if (!body) return NO_THEME;
  const key = `t${createHash("sha256").update(body).digest("hex").slice(0, 12)}`;
  // `--look` names the sheet a page shows, so the page can tell it from the key in a snapshot.
  return { css: `${body}\n:root { --look: ${key}; }\n`, key };
}

/** Every colour token for a document that loads no stylesheet: the page's own, then the Pi theme's over them. */
export const inlineColors = (sheet?: { css: string }): string => `${webThemeSheet(PAGE_PALETTES).css}${sheet?.css ?? ""}`;

/**
 * The web's theme source: the dashboard's theme setting, resolved once before the server listens and again every
 * few seconds. A failed read keeps the last good sheet (the empty one at first) and is reported once.
 */
export async function startWebTheme(options: { env?: NodeJS.ProcessEnv; intervalMs?: number; report?: (message: string) => void; appearance?: () => Promise<TerminalAppearance> } = {}): Promise<WebThemeSource> {
  const env = options.env ?? process.env;
  let catalog: DashboardThemeCatalog | undefined;
  /** A named theme the catalog did not have when last reloaded: the catalog is not reloaded for it again. */
  let missing: string | undefined;
  let sheet = NO_THEME;
  let marks: WebMarks = { projectColors: true, modelIcons: false };
  let reported: string | undefined;

  const palette = async (name: string | undefined): Promise<WebPalette | undefined> => {
    // Pi's built-ins keep the page's own palette.
    if (!name || name === "dark" || name === "light") return undefined;
    const find = () => catalog!.options.find((option) => option.name === name);
    if (!find() && name !== missing) {
      catalog = await loadGlobalThemeCatalog(env);
      missing = find() ? undefined : name;
    }
    const path = find()?.sourcePath;
    const file = path ? await readThemeJson(path) : undefined;
    return file && webTheme(file);
  };
  const savedMarks = async (): Promise<WebMarks> => ({ projectColors: await dashboardFlag("webProjectColors", env), modelIcons: await dashboardFlag("webModelIcons", env) });
  const savedSetting = async () => dashboardThemeSetting(await effectiveDashboardThemePreference(env), env);
  const sheetFor = async (setting: string): Promise<WebThemeSheet> => {
    const pair = parseAutomaticTheme(setting);
    return pair ? webThemeSheet({ light: await palette(pair.lightTheme), dark: await palette(pair.darkTheme) })
      : webThemeSheet({ fixed: await palette(resolveThemeName(setting, "dark")) });
  };
  const resolve = async (): Promise<WebThemeSheet> => {
    // First, so a theme that cannot be read never holds the switches back.
    marks = await savedMarks();
    const setting = await savedSetting();
    catalog ??= await loadGlobalThemeCatalog(env);
    return sheetFor(setting);
  };
  /** The catalog as it is now, when it has every theme `setting` names: one can be removed while a picker shows it. */
  const catalogWith = async (setting: string): Promise<DashboardThemeCatalog | undefined> => {
    catalog = await loadGlobalThemeCatalog(env);
    const pair = parseAutomaticTheme(setting);
    const names = pair ? [pair.lightTheme, pair.darkTheme] : [setting];
    return names.every((name) => catalog!.options.some((option) => option.name === name)) ? catalog : undefined;
  };
  let running: Promise<void> | undefined;
  const tick = (): Promise<void> => running ??= resolve().then(
    (next) => { sheet = next; reported = undefined; },
    (error: unknown) => {
      // Settings or a theme file caught mid-write, or broken: the last good sheet stays.
      const message = error instanceof Error ? error.message : String(error);
      if (message !== reported) { reported = message; options.report?.(message); }
    },
  ).finally(() => { running = undefined; });

  await tick();
  const timer = setInterval(() => { void tick(); }, options.intervalMs ?? 5_000);
  timer.unref();
  return {
    current: () => sheet,
    marks: () => marks,
    async choices() {
      // Read again on every opening, so a theme installed since the start is listed.
      catalog = await loadGlobalThemeCatalog(env);
      const { syncPi, theme } = await effectiveDashboardThemePreference(env);
      const saved = await dashboardThemeSetting({ syncPi, theme }, env);
      const automatic = parseAutomaticTheme(saved);
      const setting = automatic ? `${automatic.lightTheme}/${automatic.darkTheme}` : saved.trim();
      // A slash in a name would read as an automatic pair.
      const names = catalog.options.map((option) => option.name).filter((name) => !name.includes("/"));
      const themes = await Promise.all(names.map(async (name) => {
        const colors = await palette(name);
        return { name, ...(colors ? { marks: themeMarks(colors) } : {}) };
      }));
      return { themes, setting, syncPi, pair: createThemeDialog({ names, setting, syncPi }).automaticPair, ...await savedMarks() };
    },
    preview: async (setting) => await catalogWith(setting) && sheetFor(setting),
    async save({ setting, syncPi, projectColors, modelIcons }, sessions, exec) {
      const flags = { ...(projectColors === undefined ? {} : { webProjectColors: projectColors }), ...(modelIcons === undefined ? {} : { webModelIcons: modelIcons }) };
      let note: string | undefined;
      if (setting === undefined) await setDashboardFlags(flags, env);
      else {
        const known = await catalogWith(setting);
        if (!known) throw new Error("Theme is not installed; open Theme again");
        const selection = dashboardThemeForSetting(known, setting, await (options.appearance ?? (() => readDashboardAppearance(env)))());
        note = await saveDashboardTheme({ setting, syncPi, flags, selection, sessions, visible: () => "keep", env, ...(exec ? { exec } : {}) });
      }
      // A read that began before the save may still hold the old theme.
      await running;
      await tick();
      return note;
    },
    stop: () => clearInterval(timer),
  };
}
