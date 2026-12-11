const fs = require("node:fs");
const path = require("node:path");

let chromium;
try {
  ({ chromium } = require("playwright-core"));
} catch {
  ({ chromium } = require("/tmp/opencode/render/node_modules/playwright-core"));
}

const ROOT = __dirname;
const CHROME =
  process.env.CHROME_PATH ||
  "/nix/store/qa9cnw4v5xkxyip6mb9kxqfq1z4x2dx1-chromium-138.0.7204.100/bin/chromium";
const OUT = "/tmp/opencode/spark-stills";

(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: CHROME,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--force-color-profile=srgb"]
  });
  const page = await browser.newPage({
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1
  });
  await page.goto("file://" + path.join(ROOT, "index.html"));
  await page.waitForFunction(() => window.ready === true, null, { timeout: 30000 });
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  const times = [1.2, 3.0, 5.8, 7.2, 8.5, 9.4, 10.7, 12.6, 16.2, 20.2, 22.4, 26.8, 29.0, 31.8, 34.8, 37.8, 39.7, 40.3, 41.8, 44.4, 45.8, 47.5, 50.5];
  for (const t of times) {
    await page.evaluate((time) => window.renderAt(time), t);
    await page.screenshot({
      path: path.join(OUT, `t${String(t.toFixed(1)).replace(".", "_")}.png`),
      animations: "disabled"
    });
  }
  await browser.close();
  console.log("wrote", times.length, "stills to", OUT);
})();
