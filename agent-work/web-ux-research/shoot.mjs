import { chromium } from "/Users/manager/.pi/agent/npm/node_modules/playwright/index.mjs";
const b = await chromium.launch({ channel: "chrome" });
const base = "http://127.0.0.1:4747";
for (const [name, w, hgt, scheme] of [["phone", 390, 844, "dark"], ["phone-light", 390, 844, "light"], ["tablet", 900, 1000, "dark"], ["desk", 1440, 900, "dark"], ["desk-light", 1440, 900, "light"]]) {
  const c = await b.newContext({ viewport: { width: w, height: hgt }, colorScheme: scheme, deviceScaleFactor: 2, hasTouch: w < 800 });
  const p = await c.newPage();
  await p.goto(base + "/"); await p.waitForSelector(".row-main"); await p.waitForTimeout(800);
  await p.screenshot({ path: `/tmp/uxshots/${name}-list.png` });
  const href = await p.locator(".row-main").first().getAttribute("href");
  await p.goto(base + "/" + href); await p.waitForTimeout(1500);
  await p.screenshot({ path: `/tmp/uxshots/${name}-chat.png` });
  if (name === "desk" || name === "phone") {
    await p.keyboard.press("Meta+k"); await p.waitForTimeout(400);
    await p.screenshot({ path: `/tmp/uxshots/${name}-palette.png` });
    await p.keyboard.press("Escape");
    await p.goto(base + "/#/usage"); await p.waitForTimeout(1000);
    await p.screenshot({ path: `/tmp/uxshots/${name}-usage.png` });
  }
  if (name === "desk") { await p.goto(base + "/#/board"); await p.waitForTimeout(1000); await p.screenshot({ path: `/tmp/uxshots/${name}-board.png` }); }
  await c.close();
}
await b.close();
