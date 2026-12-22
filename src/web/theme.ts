import { createHash } from "node:crypto";
import { colorToHex, colorToOklch, colorToRgb, oklchColor, parseColor, rgbColor } from "@earendil-works/pi-tui";
import { effectiveDashboardThemePreference } from "../core/config.js";
import {
  dashboardThemeSetting, hexRgb, loadGlobalThemeCatalog, luminance, mixRgb, parseAutomaticTheme, readThemeJson, resolveThemeName, rgbHex,
  type DashboardThemeCatalog, type PiThemeFile, type Rgb,
} from "../tui/theme.js";

/** The page's colour tokens from one Pi theme, each already readable on the surfaces it is drawn on. */
export interface WebPalette { scheme: "light" | "dark"; tokens: Record<string, string> }
/** The stylesheet `/theme.css` serves, and the key the snapshot carries so an open page notices a change. */
export interface WebThemeSheet { css: string; key: string }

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
  if (rejected || !page || !accentIn || !border || !successIn || !warningIn || !errorIn || !mutedIn) return undefined;

  // The pole is the end of the scale the text sits at: it names the scheme and is where a weak text colour moves.
  const pole = contrast(WHITE, page) >= contrast(BLACK, page) ? WHITE : BLACK;
  const scheme = pole === WHITE ? "dark" : "light";
  const firstText = lift(color(colors.text) ?? color(colors.userMessageText) ?? (Object.hasOwn(vars, "text") ? color("text") : undefined) ?? pole, pole, [page], 7);
  const band = apart(color(file.export?.cardBg) ?? derived?.band ?? page, page, firstText, 0.06);
  const plate = apart(color(colors.toolPendingBg) ?? color(colors.selectedBg) ?? band, band, firstText, 0.08);
  if (rejected) return undefined;
  // The one recessed surface, the readout: darker than every other surface, also in a theme whose panels step darker than its page.
  const deepest = [page, band, plate].reduce((low, next) => luminance(next) < luminance(low) ? next : low);
  const lcd = mixRgb(deepest, BLACK, scheme === "dark" ? 0.35 : 0.06);
  const surfaces = [page, band, plate, lcd];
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
  const accent = ink(accentIn), success = ink(successIn), warning = ink(warningIn), error = ink(errorIn);
  const edge = lift(border, text, [page, band, plate], EDGE_RATIO);
  const onAccent = contrast(page, accent) >= contrast(text, accent) ? page : text;
  // Your own messages: the theme's bubble, moved toward the page until the text reads on it.
  const youWash = lift(base ?? mixRgb(accent, page, 0.85), page, [text], TEXT_RATIO);

  const reads = [text, muted, accent, success, warning, error].every(readable)
    && [page, band, plate].every((surface) => contrast(edge, surface) >= EDGE_RATIO)
    && contrast(text, youWash) >= TEXT_RATIO && contrast(onAccent, accent) >= TEXT_RATIO;
  if (!reads) return undefined;
  const hex = rgbHex;
  return {
    scheme,
    tokens: {
      "--page": hex(page), "--band": hex(band), "--plate": hex(plate), "--lcd": hex(lcd), "--lcd-text": hex(text),
      "--text": hex(text), "--muted": hex(muted), "--rule": hex(mixRgb(border, page, 0.5)), "--edge": hex(edge),
      "--accent": hex(accent), "--on-accent": hex(onAccent), "--success": hex(success), "--warning": hex(warning), "--error": hex(error),
      "--you-wash": hex(youWash), "--key-skirt": hex(edge), "--shadow": scheme === "dark" ? "rgb(0 0 0 / 0.45)" : "rgb(0 0 0 / 0.18)",
    },
  };
}

const NO_THEME: WebThemeSheet = { css: "", key: "none" };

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

/**
 * The web's theme source: the dashboard's theme setting, resolved once before the server listens and again every
 * few seconds. A failed read keeps the last good sheet (the empty one at first) and is reported once.
 */
export async function startWebTheme(options: { env?: NodeJS.ProcessEnv; intervalMs?: number; report?: (message: string) => void } = {}): Promise<{ current(): WebThemeSheet; stop(): void }> {
  const env = options.env ?? process.env;
  let catalog: DashboardThemeCatalog | undefined;
  /** A named theme the catalog did not have when last reloaded: the catalog is not reloaded for it again. */
  let missing: string | undefined;
  let sheet = NO_THEME;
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
  const resolve = async (): Promise<WebThemeSheet> => {
    const setting = await dashboardThemeSetting(await effectiveDashboardThemePreference(env), env);
    catalog ??= await loadGlobalThemeCatalog(env);
    const pair = parseAutomaticTheme(setting);
    return pair ? webThemeSheet({ light: await palette(pair.lightTheme), dark: await palette(pair.darkTheme) })
      : webThemeSheet({ fixed: await palette(resolveThemeName(setting, "dark")) });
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
  return { current: () => sheet, stop: () => clearInterval(timer) };
}
