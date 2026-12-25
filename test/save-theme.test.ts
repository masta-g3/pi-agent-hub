import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { liveChromeTargets, saveDashboardTheme } from "../src/app/save-theme.js";
import { withFileLock } from "../src/core/atomic-json.js";
import { effectiveDashboardThemePreference } from "../src/core/config.js";
import { loadThemeCommand, themeCommandPath } from "../src/core/theme-command.js";
import type { TmuxExec } from "../src/core/tmux.js";
import { dashboardThemeForSetting, loadGlobalThemeCatalog, readGlobalPiThemeSetting } from "../src/tui/theme.js";
import { deferred, managedSession } from "./helpers.js";
import { validTheme } from "./fixtures/pi-theme.js";

/** A temporary Pi profile and Hub directory, with one custom theme, and a tmux that only records. */
async function profile(settings: Record<string, unknown>) {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-save-theme-"));
  const agent = join(root, "agent"), hub = join(root, "hub"), themes = join(agent, "themes");
  await mkdir(themes, { recursive: true });
  await mkdir(hub);
  await writeFile(join(themes, "custom.json"), JSON.stringify(validTheme("custom", "#abcdef")), "utf8");
  await writeFile(join(agent, "settings.json"), JSON.stringify({ defaultProvider: "openai", themes: [themes], ...settings }), "utf8");
  const env = { PI_CODING_AGENT_DIR: agent, PI_AGENT_HUB_DIR: hub };
  const tmux: string[][] = [];
  const exec: TmuxExec = { async exec(_command, args) { tmux.push(args); return { stdout: "", stderr: "" }; } };
  const catalog = await loadGlobalThemeCatalog(env);
  const settingsFile = async () => JSON.parse(await readFile(join(agent, "settings.json"), "utf8")) as Record<string, unknown>;
  const save = (setting: string, syncPi: boolean, more: Partial<Parameters<typeof saveDashboardTheme>[0]> = {}) => saveDashboardTheme({
    setting, syncPi, selection: dashboardThemeForSetting(catalog, setting, "light"), sessions: [managedSession("a", { status: "waiting" }), managedSession("b", { status: "stopped" })], visible: () => "keep", env, exec, ...more,
  });
  return { env, hub, agent, tmux, save, settingsFile, cleanup: () => rm(root, { recursive: true, force: true }) };
}

test("a synced save changes Pi's setting, clears Hub's own and asks live sessions to follow", async () => {
  const p = await profile({ theme: "dark" });
  try {
    await writeFile(join(p.hub, "config.json"), JSON.stringify({ version: 1, dashboard: { themeSync: false, theme: "light" } }), "utf8");
    const order: string[] = [];
    const note = await p.save("custom", true, { saved: async () => { order.push(`${await readGlobalPiThemeSetting(p.env)}:${p.tmux.length}`); } });
    assert.equal(note, undefined);
    assert.deepEqual(order, ["custom:0"], "the caller applies the saved theme before the sessions' status bars change");
    assert.equal((await p.settingsFile()).defaultProvider, "openai", "other settings stay");
    assert.deepEqual(await effectiveDashboardThemePreference(p.env), { syncPi: true });
    const command = await loadThemeCommand(p.env);
    assert.deepEqual([command?.themeSetting, command?.resolvedTheme], ["custom", "custom"]);
    assert.equal(p.tmux.length, 1, "only the live session");
    assert.ok(p.tmux[0]!.includes("pi-agent-hub-a"));
    assert.equal(p.tmux[0]!.includes("status"), false, "`keep` never touches whether the bar shows");
  } finally { await p.cleanup(); }
});

test("an automatic pair is saved whole and sessions get the side that shows now", async () => {
  const p = await profile({ theme: "dark" });
  try {
    await p.save("custom/dark", true, { visible: () => false });
    assert.equal(await readGlobalPiThemeSetting(p.env), "custom/dark");
    const command = await loadThemeCommand(p.env);
    assert.deepEqual([command?.themeSetting, command?.resolvedTheme], ["custom/dark", "custom"]);
    assert.deepEqual(p.tmux[0]!.slice(0, 5), ["set-option", "-t", "pi-agent-hub-a", "status", "off"], "a pinned session's bar stays hidden");
  } finally { await p.cleanup(); }
});

test("without sync only Hub's own theme changes", async () => {
  const p = await profile({ theme: "dark" });
  try {
    await p.save("custom", false);
    assert.equal(await readGlobalPiThemeSetting(p.env), "dark");
    assert.deepEqual(await effectiveDashboardThemePreference(p.env), { syncPi: false, theme: "custom" });
    assert.equal(await loadThemeCommand(p.env), undefined);
    assert.deepEqual(p.tmux, []);
  } finally { await p.cleanup(); }
});

test("a failed save changes nothing: Pi's old theme returns, also when it had none", async () => {
  for (const theme of ["dark", "one/two/three", undefined]) {
    const p = await profile(theme ? { theme } : {});
    try {
      await writeFile(join(p.hub, "config.json"), "{", "utf8");
      let applied = false;
      await assert.rejects(p.save("custom", true, { saved: () => { applied = true; } }), /JSON/u);
      const settings = await p.settingsFile();
      assert.equal(settings.theme, theme);
      assert.equal("theme" in settings, theme !== undefined);
      assert.equal(await loadThemeCommand(p.env), undefined);
      assert.equal(applied, false);
      assert.deepEqual(p.tmux, []);
    } finally { await p.cleanup(); }
  }
});

test("a failed Pi write leaves Hub's setting alone", async () => {
  const p = await profile({ theme: "dark" });
  try {
    await writeFile(join(p.hub, "config.json"), JSON.stringify({ version: 1, dashboard: { themeSync: false, theme: "light" } }), "utf8");
    await writeFile(join(p.agent, "settings.json"), "{", "utf8");
    await assert.rejects(p.save("custom", true), /global settings/u);
    assert.deepEqual(await effectiveDashboardThemePreference(p.env), { syncPi: false, theme: "light" });
  } finally { await p.cleanup(); }
});

test("a second save waits until the first is done", async () => {
  const p = await profile({ theme: "dark" });
  try {
    const first = deferred(), held = deferred();
    const holding = withFileLock(themeCommandPath(p.env), () => { held.resolve(); return first.promise; });
    // Callers that start together race for the lock: the second starts only once the first has it.
    await held.promise;
    const second = p.save("custom", true);
    await new Promise((done) => setTimeout(done, 80));
    assert.equal(await readGlobalPiThemeSetting(p.env), "dark", "nothing is written while another save runs");
    first.resolve();
    await Promise.all([holding, second]);
    assert.equal(await readGlobalPiThemeSetting(p.env), "custom");
  } finally { await p.cleanup(); }
});

test("a theme that running sessions could not be told about is saved, with a note", async () => {
  const p = await profile({ theme: "dark" });
  try {
    await mkdir(join(p.hub, "theme-command.json"));
    let applied = false;
    const note = await p.save("custom", true, { saved: () => { applied = true; } });
    assert.match(note ?? "", /^running sessions keep their theme: /u);
    assert.equal(await readGlobalPiThemeSetting(p.env), "custom");
    assert.equal(applied, true);
    assert.deepEqual(p.tmux, [], "a session that keeps its theme keeps its status bar");
  } finally { await p.cleanup(); }
});

test("liveChromeTargets restyles live parents and subagents only", () => {
  const parent = managedSession("parent", { status: "waiting" });
  const child = managedSession("child", { status: "running", kind: "subagent", parentId: "parent" });
  const stopped = managedSession("stopped", { status: "stopped" });
  const failed = managedSession("failed", { status: "error", kind: "subagent", parentId: "parent" });
  assert.deepEqual(liveChromeTargets([parent, child, stopped, failed]), [parent, child]);
});
