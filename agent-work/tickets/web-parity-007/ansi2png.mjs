// Renders `tmux capture-pane -e` output to a PNG: SGR colours, bold, dim, italic. Usage: node ansi2png.mjs <in.ansi> <out.png>
import { chromium } from "/Users/manager/.pi/agent/npm/node_modules/playwright/index.mjs";
import { readFileSync, writeFileSync } from "node:fs";
const [src, out] = process.argv.slice(2);
const BASE = ["#15161e","#f7768e","#9ece6a","#e0af68","#7aa2f7","#bb9af7","#7dcfff","#a9b1d6","#414868","#f7768e","#9ece6a","#e0af68","#7aa2f7","#bb9af7","#7dcfff","#c0caf5"];
const c256 = (n) => n < 16 ? BASE[n] : n < 232 ? (() => { const v = n - 16, r = Math.floor(v / 36), g = Math.floor(v / 6) % 6, b = v % 6, f = (x) => x ? 55 + x * 40 : 0; return `rgb(${f(r)},${f(g)},${f(b)})`; })() : `rgb(${8 + (n - 232) * 10},${8 + (n - 232) * 10},${8 + (n - 232) * 10})`;
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
let st = {};
const css = () => [st.fg && `color:${st.fg}`, st.bg && `background:${st.bg}`, st.b && "font-weight:700", st.d && "opacity:.6", st.i && "font-style:italic", st.u && "text-decoration:underline"].filter(Boolean).join(";");
const lines = readFileSync(src, "utf8").replace(/\n+$/, "").split("\n").map((line) => {
  let html = ""; let last = 0;
  for (const m of line.matchAll(/\x1b\[([0-9;:]*)m/g)) {
    if (m.index > last) html += `<span style="${css()}">${esc(line.slice(last, m.index))}</span>`;
    last = m.index + m[0].length;
    const p = (m[1] || "0").split(/[;:]/).map(Number);
    for (let i = 0; i < p.length; i++) {
      const n = p[i];
      if (n === 0) st = {}; else if (n === 1) st.b = 1; else if (n === 2) st.d = 1; else if (n === 3) st.i = 1; else if (n === 4) st.u = 1;
      else if (n === 22) { st.b = 0; st.d = 0; } else if (n === 23) st.i = 0; else if (n === 24) st.u = 0;
      else if (n >= 30 && n <= 37) st.fg = BASE[n - 30]; else if (n >= 90 && n <= 97) st.fg = BASE[n - 82]; else if (n === 39) st.fg = undefined;
      else if (n >= 40 && n <= 47) st.bg = BASE[n - 40]; else if (n >= 100 && n <= 107) st.bg = BASE[n - 92]; else if (n === 49) st.bg = undefined;
      else if (n === 38 || n === 48) { const k = n === 38 ? "fg" : "bg"; if (p[i + 1] === 2) { st[k] = `rgb(${p[i + 2]},${p[i + 3]},${p[i + 4]})`; i += 4; } else if (p[i + 1] === 5) { st[k] = c256(p[i + 2]); i += 2; } }
    }
  }
  if (last < line.length) html += `<span style="${css()}">${esc(line.slice(last))}</span>`;
  return html || " ";
});
const page = `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#1a1b26}pre{margin:0;padding:14px 16px;font:14px/1.32 "SF Mono",Menlo,monospace;color:#c0caf5;display:inline-block;white-space:pre}</style><pre>${lines.join("\n")}</pre>`;
const file = out.replace(/\.png$/, ".html"); writeFileSync(file, page);
const b = await chromium.launch({ channel: "chrome" });
const p = await b.newPage({ viewport: { width: 1500, height: 900 }, deviceScaleFactor: 2 });
await p.goto(`file://${file}`); await p.locator("pre").screenshot({ path: out }); await b.close();
