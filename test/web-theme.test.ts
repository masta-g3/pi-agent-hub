import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { colorToOklch, parseColor } from "@earendil-works/pi-tui";
import { inlineColors, PAGE_PALETTES, startWebTheme, themeMarks, webTheme, webThemeSheet, type WebPalette } from "../src/web/theme.js";
import { validTheme } from "./fixtures/pi-theme.js";
import { managedSession } from "./helpers.js";

const rgb = (hex: string) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255).map((v) => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const lum = (hex: string) => { const [r, g, b] = rgb(hex); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; };
const contrast = (a: string, b: string) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi! + 0.05) / (lo! + 0.05); };

/** Every pair the page draws, at the ratio it needs. */
function assertReadable(palette: WebPalette, name: string): void {
  const t = palette.tokens;
  for (const surface of ["--page", "--band", "--plate"]) {
    for (const ink of ["--text", "--muted", "--accent", "--success", "--warning", "--error", "--diff-add", "--diff-del"]) {
      assert.ok(contrast(t[ink]!, t[surface]!) >= 4.5, `${name}: ${ink} on ${surface} is ${contrast(t[ink]!, t[surface]!).toFixed(2)}`);
    }
  }
  for (const surface of ["--page", "--band", "--plate"]) assert.ok(contrast(t["--edge"]!, t[surface]!) >= 3, `${name}: --edge on ${surface} is ${contrast(t["--edge"]!, t[surface]!).toFixed(2)}`);
  assert.equal(t["--you-wash"], undefined);
  assert.ok(contrast(t["--on-accent"]!, t["--accent"]!) >= 4.5, `${name}: on-accent on accent`);
  assert.ok(contrast(t["--band"]!, t["--page"]!) >= 1.05 && contrast(t["--plate"]!, t["--band"]!) >= 1.05, `${name}: three surface steps`);
  assert.equal(t["--lcd"], undefined);
  assert.equal(t["--lcd-text"], undefined);
}

const CITRUS_DARK = {
  vars: { bg: "#172016", panel: "#1E2A1A", panelAlt: "#29371E", selected: "#3B5020", border: "#5B7138", accent: "#C6E64A", green: "#A6D957", red: "#FF8274", yellow: "#F2D36B", text: "#EEF3D9", muted: "#BBC8A0" },
  colors: { accent: "accent", border: "border", success: "green", error: "red", warning: "yellow", muted: "muted", text: "", userMessageText: "", selectedBg: "selected", userMessageBg: "panel", toolPendingBg: "panelAlt" },
  export: { pageBg: "#172016", cardBg: "#1E2A1A", infoBg: "#2D3C23" },
};
const CITRUS_LIGHT = {
  vars: { bg: "#FAFBEF", panel: "#F1F4DE", panelAlt: "#E6EDC7", selected: "#D2E38D", border: "#B8C68A", accent: "#547714", green: "#3F7B17", red: "#B94139", yellow: "#966300", text: "#28382D", muted: "#5F6D5B" },
  colors: { accent: "accent", border: "border", success: "green", error: "red", warning: "yellow", muted: "muted", text: "", userMessageText: "text", selectedBg: "selected", userMessageBg: "panel", toolPendingBg: "panelAlt" },
  export: { pageBg: "#FAFBEF", cardBg: "#F1F4DE", infoBg: "#F5F0D3" },
};

test("a dark theme gives its own surfaces, text, accent and state colours, and every pair reads", () => {
  const palette = webTheme(CITRUS_DARK)!;
  assert.equal(palette.scheme, "dark");
  // The theme leaves `text` and `userMessageText` empty (Pi's terminal default): the text colour is its `text` variable.
  assert.deepEqual(
    Object.fromEntries(["--page", "--band", "--plate", "--text", "--accent", "--success", "--warning", "--error", "--muted", "--on-accent"].map((name) => [name, palette.tokens[name]])),
    { "--page": "#172016", "--band": "#1e2a1a", "--plate": "#29371e", "--text": "#eef3d9", "--accent": "#c6e64a", "--success": "#a6d957", "--warning": "#f2d36b", "--error": "#ff8274", "--muted": "#bbc8a0", "--on-accent": "#172016" },
  );
  assertReadable(palette, "citrus dark");
  // The border is 3.1:1 on the page but under 3:1 on the plate, so the control edge is lifted and the rule is not.
  assert.notEqual(palette.tokens["--edge"], "#5b7138");
});

test("a light theme keeps its surfaces and has its weak colours lifted, not dropped", () => {
  const palette = webTheme(CITRUS_LIGHT)!;
  assert.equal(palette.scheme, "light");
  assert.equal(palette.tokens["--page"], "#fafbef");
  assert.equal(palette.tokens["--text"], "#28382d");
  assertReadable(palette, "citrus light");
  // Its border is 1.8:1 on the page: the edge moves toward the text until it reads as a control's edge.
  assert.ok(contrast("#b8c68a", "#fafbef") < 3);
  assert.notEqual(palette.tokens["--edge"], "#b8c68a");
});

for (const theme of [
  {
    name: "catppuccin-latte",
    colors: { accent: "#1e66f5", success: "#40a02b", warning: "#df8e1d", error: "#d20f39", text: "#4c4f69", muted: "#6c6f85", border: "#acb0be", userMessageBg: "#e6e9ef", toolPendingBg: "#dce0e8" },
    export: { pageBg: "#eff1f5", cardBg: "#e6e9ef" },
  },
  {
    name: "solarized-dark",
    colors: { accent: "#268bd2", success: "#859900", warning: "#b58900", error: "#dc322f", text: "#93a1a1", muted: "#839496", border: "#2f5a66", userMessageBg: "#073642", toolPendingBg: "#0b3c49" },
    export: { pageBg: "#002b36", cardBg: "#073642" },
  },
]) {
  test(`${theme.name}: weak inks keep their hue and most of their chroma when made readable`, () => {
    const palette = webTheme(theme)!;
    assertReadable(palette, theme.name);
    // Keep the same contrast reference even though the recessed surface is no longer drawn.
    if (theme.name === "catppuccin-latte") assert.equal(palette.tokens["--accent"], "#014ddb");
    for (const ink of ["accent", "success", "warning", "error"] as const) {
      const source = colorToOklch(parseColor(theme.colors[ink]));
      const adjusted = colorToOklch(parseColor(palette.tokens[`--${ink}`]!));
      const delta = Math.abs(source.h - adjusted.h);
      assert.ok(Math.min(delta, 360 - delta) <= 3, `${ink}: hue changed from ${source.h} to ${adjusted.h}`);
      assert.ok(adjusted.c >= source.c * 0.6, `${ink}: chroma fell from ${source.c} to ${adjusted.c}`);
    }
  });
}

test("surfaces that do not separate and a weak state colour are adjusted", () => {
  const flat = { ...CITRUS_DARK, vars: { ...CITRUS_DARK.vars, red: "#8a4a44" }, colors: { ...CITRUS_DARK.colors, toolPendingBg: "panel" }, export: { pageBg: "#172016", cardBg: "#172016" } };
  assert.ok(contrast("#8a4a44", "#172016") < 4.5);
  const palette = webTheme(flat)!;
  assert.notEqual(palette.tokens["--band"], palette.tokens["--page"]);
  assert.notEqual(palette.tokens["--error"], "#8a4a44");
  assert.equal(palette.tokens["--success"], flat.vars.green.toLowerCase(), "the already readable green stays unchanged");
  assertReadable(palette, "flat");
});

test("the diff colours are the theme's own, made readable; an unset one takes the state colour", () => {
  const themed = webTheme({ ...CITRUS_DARK, colors: { ...CITRUS_DARK.colors, toolDiffAdded: "#66ddaa", toolDiffRemoved: "#663333" } })!;
  assert.equal(themed.tokens["--diff-add"], "#66ddaa");
  assert.notEqual(themed.tokens["--diff-del"], "#663333");
  assertReadable(themed, "own diff colours");
  const unset = webTheme({ ...CITRUS_DARK, colors: { ...CITRUS_DARK.colors, toolDiffAdded: "" } })!;
  assert.equal(unset.tokens["--diff-add"], unset.tokens["--success"]);
  assert.equal(unset.tokens["--diff-del"], unset.tokens["--error"]);
});

test("a theme without an export block takes its surfaces from the user message background, as Pi's HTML export does", () => {
  const { export: _unused, ...plain } = CITRUS_DARK;
  const palette = webTheme(plain)!;
  // Dark: the page is the base at 70% brightness, the band at 85%.
  assert.equal(palette.tokens["--page"], "#151d12");
  assert.equal(palette.tokens["--band"], "#1a2416");
  assertReadable(palette, "no export");
});

test("short hex, chained variables, okhsl and 256-colour values all resolve; an empty value is unset", () => {
  const palette = webTheme({
    vars: { ink: "#efe", ink2: "ink", lime: "okhsl(100 80% 80%)", constructor: "#ff0000" },
    colors: { accent: "lime", border: 244, success: "#9c6", error: "#f87", warning: "#ed6", muted: "#bca", text: "ink2", selectedBg: "#352", userMessageBg: "#121", toolPendingBg: "" },
    export: { pageBg: "#121" },
  })!;
  assert.equal(palette.tokens["--page"], "#112211");
  assert.equal(palette.tokens["--text"], "#eeffee");
  assert.match(palette.tokens["--accent"]!, /^#[0-9a-f]{6}$/u);
  // `toolPendingBg` is empty, so the plate falls back to the selection colour.
  assert.equal(palette.tokens["--plate"], "#335522");
  assertReadable(palette, "mixed notations");
});

test("a value the parser rejects, a missing required colour, or no surface at all gives no palette", () => {
  assert.equal(webTheme({ ...CITRUS_DARK, colors: { ...CITRUS_DARK.colors, accent: "not-a-colour" } }), undefined);
  const { muted: _muted, ...withoutMuted } = CITRUS_DARK.colors;
  assert.equal(webTheme({ ...CITRUS_DARK, colors: withoutMuted }), undefined);
  assert.equal(webTheme({ colors: { accent: "#fff", border: "#888", success: "#0f0", error: "#f00", warning: "#ff0", muted: "#aaa" } }), undefined);
  // A variable named like an object method is not a variable.
  assert.equal(webTheme({ ...CITRUS_DARK, colors: { ...CITRUS_DARK.colors, accent: "toString" } }), undefined);
});

test("a theme no adjustment can make readable gives no palette at all, and the adjustment ends", () => {
  // This grey sits between the two: white text is 4.48:1 on the page, and black text falls under 4.5:1 on the recessed contrast reference.
  const grey = { colors: { accent: "#777777", border: "#777777", success: "#777777", error: "#777777", warning: "#777777", muted: "#777777", selectedBg: "#7c7c7c", userMessageBg: "#777777", toolPendingBg: "#7c7c7c" }, export: { pageBg: "#777777", cardBg: "#777777" } };
  assert.equal(webTheme(grey), undefined);
});

test("a fixed theme is one unconditional rule; a pair follows the device; nothing usable is an empty sheet", () => {
  const dark = webTheme(CITRUS_DARK)!, light = webTheme(CITRUS_LIGHT)!;
  const fixed = webThemeSheet({ fixed: dark });
  assert.doesNotMatch(fixed.css, /@media/u);
  assert.match(fixed.css, /:root \{ color-scheme: dark; --page: #172016;/u);
  assert.match(fixed.css, new RegExp(`--look: ${fixed.key};`, "u"));
  const pair = webThemeSheet({ light, dark });
  assert.match(pair.css, /@media \(prefers-color-scheme: dark\) \{ :root \{ color-scheme: dark; --page: #172016;/u);
  assert.match(pair.css, /@media \(prefers-color-scheme: light\) \{ :root \{ color-scheme: light; --page: #fafbef;/u);
  assert.notEqual(pair.key, fixed.key);
  assert.deepEqual(webThemeSheet({}), { css: "", key: "none" });
  // Half a pair: the other scheme keeps the page's own palette.
  assert.doesNotMatch(webThemeSheet({ dark }).css, /prefers-color-scheme: light/u);
  // No colour reaches the sheet except as a hex value or the shadow's fixed alpha.
  assert.doesNotMatch(fixed.css.replace(/rgb\(0 0 0 \/ 0\.\d+\)/gu, ""), /[<>"'\\]|url\(|@import/u);
});

/** A Pi agent directory with two themes Pi's loader accepts, shaped like the citrus pair. */
async function agentWith(settings: Record<string, unknown>): Promise<{ env: NodeJS.ProcessEnv; themes: string; agent: string }> {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-web-theme-"));
  const agent = join(root, "agent"), themes = join(agent, "themes");
  await mkdir(themes, { recursive: true });
  const file = (name: string, source: typeof CITRUS_DARK) => {
    const base = validTheme(name, "#778899");
    return JSON.stringify({ ...base, vars: source.vars, colors: { ...base.colors, ...source.colors }, export: source.export });
  };
  await writeFile(join(themes, "citrus-dark.json"), file("citrus-dark", CITRUS_DARK), "utf8");
  await writeFile(join(themes, "citrus-light.json"), file("citrus-light", CITRUS_LIGHT), "utf8");
  await writeFile(join(agent, "settings.json"), JSON.stringify({ themes: [themes], ...settings }), "utf8");
  return { env: { PI_CODING_AGENT_DIR: agent, PI_AGENT_HUB_DIR: join(root, "hub") }, themes, agent };
}

test("the web follows the dashboard's theme setting: a fixed theme, a pair, and Pi's built-ins as the grey palette", async () => {
  const fixed = await agentWith({ theme: "citrus-dark" });
  const source = await startWebTheme({ env: fixed.env, intervalMs: 20 });
  try {
    assert.match(source.current().css, /:root \{ color-scheme: dark; --page: #172016;/u);
    assert.doesNotMatch(source.current().css, /@media/u);
    const before = source.current().key;
    // A changed theme file reaches the sheet on a later tick, without a restart.
    const base = validTheme("citrus-dark", "#778899");
    await writeFile(join(fixed.themes, "citrus-dark.json"), JSON.stringify({ ...base, vars: CITRUS_DARK.vars, colors: { ...base.colors, ...CITRUS_DARK.colors }, export: { pageBg: "#101810", cardBg: "#1E2A1A" } }), "utf8");
    for (let tries = 0; tries < 100 && source.current().key === before; tries += 1) await new Promise((done) => setTimeout(done, 20));
    assert.match(source.current().css, /--page: #101810;/u);
    // A file caught mid-write keeps the last good sheet.
    const good = source.current();
    await writeFile(join(fixed.themes, "citrus-dark.json"), "{", "utf8");
    await new Promise((done) => setTimeout(done, 120));
    assert.deepEqual(source.current(), good);
  } finally { source.stop(); }

  const pair = await agentWith({ theme: "citrus-light/citrus-dark" });
  const paired = await startWebTheme({ env: pair.env });
  try {
    assert.match(paired.current().css, /@media \(prefers-color-scheme: dark\) \{ :root \{ color-scheme: dark; --page: #172016;/u);
    assert.match(paired.current().css, /@media \(prefers-color-scheme: light\) \{ :root \{ color-scheme: light; --page: #fafbef;/u);
  } finally { paired.stop(); }

  for (const theme of ["dark", "light", undefined]) {
    const builtin = await agentWith(theme ? { theme } : {});
    const plain = await startWebTheme({ env: builtin.env });
    try { assert.deepEqual(plain.current(), { css: "", key: "none" }, String(theme)); } finally { plain.stop(); }
  }
});

test("Hub's own theme override wins while it is not synced with Pi, as on the dashboard", async () => {
  const { env } = await agentWith({ theme: "dark" });
  await mkdir(env.PI_AGENT_HUB_DIR!, { recursive: true });
  await writeFile(join(env.PI_AGENT_HUB_DIR!, "config.json"), JSON.stringify({ version: 1, dashboard: { themeSync: false, theme: "citrus-light" } }), "utf8");
  const source = await startWebTheme({ env });
  try { assert.match(source.current().css, /:root \{ color-scheme: light; --page: #fafbef;/u); } finally { source.stop(); }
});

test("a theme source that fails on its first read starts with the empty sheet and reports once", async () => {
  const { env, agent } = await agentWith({ theme: "citrus-dark" });
  await writeFile(join(agent, "settings.json"), "{", "utf8");
  const reports: string[] = [];
  const source = await startWebTheme({ env, intervalMs: 20, report: (message) => reports.push(message) });
  try {
    assert.deepEqual(source.current(), { css: "", key: "none" });
    await new Promise((done) => setTimeout(done, 120));
    assert.equal(reports.length, 1);
    // Once the settings read again, the theme arrives without a restart.
    await writeFile(join(agent, "settings.json"), JSON.stringify({ themes: [join(agent, "themes")], theme: "citrus-dark" }), "utf8");
    for (let tries = 0; tries < 150 && source.current().key === "none"; tries += 1) await new Promise((done) => setTimeout(done, 20));
    assert.match(source.current().css, /--page: #172016;/u);
  } finally { source.stop(); }
});

test("the picker's choices are the terminal's: every installed theme with its marks, the saved setting and the sync choice", async () => {
  const { env, themes } = await agentWith({ theme: "citrus-dark" });
  const source = await startWebTheme({ env });
  try {
    const first = await source.choices();
    assert.deepEqual(first, {
      themes: [{ name: "dark" }, { name: "light" }, { name: "citrus-dark", marks: themeMarks(webTheme(CITRUS_DARK)!) }, { name: "citrus-light", marks: themeMarks(webTheme(CITRUS_LIGHT)!) }],
      setting: "citrus-dark", syncPi: true, pair: { lightTheme: "light", darkTheme: "dark" }, projectColors: true, modelIcons: false,
    });
    // Installed later and unreadable on the web: listed at the next opening, without marks.
    await writeFile(join(themes, "flat.json"), JSON.stringify({ ...validTheme("flat", "#778899"), export: { pageBg: "#777777", cardBg: "#777777" } }), "utf8");
    await mkdir(env.PI_AGENT_HUB_DIR!, { recursive: true });
    await writeFile(join(env.PI_AGENT_HUB_DIR!, "config.json"), JSON.stringify({ version: 1, dashboard: { themeSync: false, theme: "citrus-light / citrus-dark" } }), "utf8");
    const next = await source.choices();
    assert.ok(next.themes.some((theme) => theme.name === "flat"));
    assert.deepEqual([next.setting, next.syncPi, next.pair], ["citrus-light/citrus-dark", false, { lightTheme: "citrus-light", darkTheme: "citrus-dark" }]);
  } finally { source.stop(); }
});

/** A theme's palette as `agentWith()` installs it. */
const installed = async (agent: string, name: string) => webTheme(JSON.parse(await readFile(join(agent, "themes", `${name}.json`), "utf8")))!;

test("a preview is one theme's sheet or a pair's, writes nothing and refuses a theme that is not installed", async () => {
  const { env, agent } = await agentWith({ theme: "dark" });
  const source = await startWebTheme({ env });
  try {
    const settings = await readFile(join(agent, "settings.json"), "utf8");
    const light = await installed(agent, "citrus-light"), dark = await installed(agent, "citrus-dark");
    assert.deepEqual(await source.preview("citrus-dark"), webThemeSheet({ fixed: dark }));
    assert.deepEqual(await source.preview("citrus-light/dark"), webThemeSheet({ light: light }));
    assert.deepEqual(await source.preview("light"), { css: "", key: "none" });
    for (const name of ["", "missing", "citrus-dark/missing", "../citrus-dark", "a/b/c"]) assert.equal(await source.preview(name), undefined, name);
    assert.deepEqual(source.current(), { css: "", key: "none" }, "the saved theme still shows");
    assert.equal(await readFile(join(agent, "settings.json"), "utf8"), settings);
    await assert.rejects(readFile(join(env.PI_AGENT_HUB_DIR!, "config.json")), /ENOENT/u);
  } finally { source.stop(); }
});

test("a web save is the terminal's save, shows at once, and a refused or failed one changes nothing", async () => {
  const { env, agent } = await agentWith({ theme: "dark" });
  const hub = env.PI_AGENT_HUB_DIR!;
  const tmux: string[][] = [];
  const exec = { async exec(_command: string, args: string[]) { tmux.push(args); return { stdout: "", stderr: "" }; } };
  const sessions = [managedSession("a", { status: "idle" })];
  const source = await startWebTheme({ env, intervalMs: 60_000, appearance: async () => "light" });
  try {
    const light = await installed(agent, "citrus-light"), dark = await installed(agent, "citrus-dark");
    assert.equal(await source.save({ setting: "citrus-light/citrus-dark", syncPi: true }, sessions, exec), undefined);
    assert.deepEqual(source.current(), webThemeSheet({ light: light, dark: dark }), "without waiting for the next read");
    assert.equal(JSON.parse(await readFile(join(agent, "settings.json"), "utf8")).theme, "citrus-light/citrus-dark");
    const command = JSON.parse(await readFile(join(hub, "theme-command.json"), "utf8"));
    assert.deepEqual([command.themeSetting, command.resolvedTheme], ["citrus-light/citrus-dark", "citrus-light"]);
    // The web does not know the dashboard's pins, so a hidden status bar stays hidden.
    assert.equal(tmux.length, 1);
    assert.equal(tmux[0]!.includes("status"), false);
    // Hub alone: Pi keeps its theme and no session is told.
    await source.save({ setting: "citrus-dark", syncPi: false }, sessions, exec);
    assert.deepEqual(source.current(), webThemeSheet({ fixed: dark }));
    assert.equal(JSON.parse(await readFile(join(agent, "settings.json"), "utf8")).theme, "citrus-light/citrus-dark");
    assert.equal(tmux.length, 1);
    const shown = source.current();
    await assert.rejects(source.save({ setting: "missing", syncPi: true }, sessions, exec), /not installed/u);
    // Removed while a picker still lists it.
    await writeFile(join(agent, "themes", "brief.json"), JSON.stringify(validTheme("brief", "#abcdef")), "utf8");
    assert.ok((await source.choices()).themes.some((theme) => theme.name === "brief"));
    await rm(join(agent, "themes", "brief.json"));
    assert.equal(await source.preview("brief"), undefined);
    await assert.rejects(source.save({ setting: "brief", syncPi: true }, sessions, exec), /not installed/u);
    await writeFile(join(hub, "config.json"), "{", "utf8");
    await assert.rejects(source.save({ setting: "citrus-light", syncPi: true }, sessions, exec), /JSON/u);
    assert.equal(JSON.parse(await readFile(join(agent, "settings.json"), "utf8")).theme, "citrus-light/citrus-dark");
    assert.deepEqual(source.current(), shown);
  } finally { source.stop(); }
});

test("switches save alone without touching the theme, Pi or sessions; with a theme a refusal changes neither", async () => {
  const { env, agent } = await agentWith({ theme: "citrus-dark" });
  const hub = env.PI_AGENT_HUB_DIR!;
  const tmux: string[][] = [];
  const exec = { async exec(_command: string, args: string[]) { tmux.push(args); return { stdout: "", stderr: "" }; } };
  const sessions = [managedSession("a", { status: "idle" })];
  const source = await startWebTheme({ env, intervalMs: 60_000, appearance: async () => "light" });
  try {
    assert.deepEqual(source.marks(), { projectColors: true, modelIcons: false });
    const pi = await readFile(join(agent, "settings.json"), "utf8"), shown = source.current();
    await source.save({ modelIcons: true }, sessions, exec);
    assert.deepEqual(source.marks(), { projectColors: true, modelIcons: true }, "without waiting for the next read");
    assert.deepEqual(JSON.parse(await readFile(join(hub, "config.json"), "utf8")).dashboard, { webModelIcons: true });
    assert.equal(await readFile(join(agent, "settings.json"), "utf8"), pi);
    await assert.rejects(readFile(join(hub, "theme-command.json")), /ENOENT/u);
    assert.deepEqual([tmux, source.current()], [[], shown]);
    await assert.rejects(source.save({ setting: "missing", syncPi: true, projectColors: false }, sessions, exec), /not installed/u);
    assert.deepEqual(source.marks(), { projectColors: true, modelIcons: true });
    await source.save({ setting: "citrus-light", syncPi: false, projectColors: false }, sessions, exec);
    assert.deepEqual(source.marks(), { projectColors: false, modelIcons: true });
    assert.deepEqual(source.current(), webThemeSheet({ fixed: await installed(agent, "citrus-light") }));
    const { projectColors, modelIcons } = await source.choices();
    assert.deepEqual([projectColors, modelIcons], [false, true]);
  } finally { source.stop(); }
});

test("a save waits for a theme read already under way, then reads again", async () => {
  const { env, agent, themes } = await agentWith({ theme: "citrus-dark" });
  const source = await startWebTheme({ env, intervalMs: 5, appearance: async () => "dark" });
  try {
    // A pipe holds the next read of the old theme until something is written to it.
    const file = join(themes, "citrus-dark.json"), old = await readFile(file, "utf8");
    await rm(file);
    execFileSync("mkfifo", [file]);
    await new Promise((done) => setTimeout(done, 60));
    const saving = source.save({ setting: "citrus-light", syncPi: true }, []);
    // The command to the sessions is the save's last write; the old read is released only after it.
    while (!await readFile(join(env.PI_AGENT_HUB_DIR!, "theme-command.json")).catch(() => undefined)) await new Promise((done) => setTimeout(done, 5));
    await new Promise((done) => setTimeout(done, 60));
    await writeFile(file, old, "utf8");
    await saving;
    assert.deepEqual(source.current(), webThemeSheet({ fixed: await installed(agent, "citrus-light") }));
  } finally { source.stop(); }
});

test("the colours a drawing gets without a Pi theme are the page's own, and a theme goes over them", async () => {
  const css = await readFile(join(import.meta.dirname, "../../web/app.css"), "utf8");
  const [light, dark] = [css.slice(css.indexOf(":root {")), css.slice(css.indexOf("@media (prefers-color-scheme: dark)"))].map((from) => from.slice(0, from.indexOf("}")));
  for (const [block, { tokens }] of [[light!, PAGE_PALETTES.light], [dark!, PAGE_PALETTES.dark]] as const) {
    for (const [name, value] of Object.entries(tokens)) assert.ok(block.includes(`${name}: ${value};`), `${name}: ${value}`);
  }
  assert.deepEqual(Object.keys(PAGE_PALETTES.light.tokens), Object.keys(PAGE_PALETTES.dark.tokens));
  assert.match(inlineColors(), /--text: #1c1c1a/u);
  const themed = inlineColors(webThemeSheet({ fixed: { scheme: "dark", tokens: { "--text": "#123456" } } }));
  assert.ok(themed.indexOf("#123456") > themed.indexOf("#e4e4df"));
});
