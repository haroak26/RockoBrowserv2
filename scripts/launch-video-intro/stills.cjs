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
const OUT_DIR = "/tmp/opencode/waitimo-intro-stills";
const TIMES = (process.env.TIMES || "0.6,2.3,3.4,3.9,4.4,4.85,5.4,6.0,6.7,7.3,8.2,9.4")
  .split(",")
  .map(Number);

(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: CHROME,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--force-color-profile=srgb"]
  });
  const page = await browser.newPage({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1
  });

  await page.goto("file://" + path.join(ROOT, "index.html"));
  await page.waitForFunction(() => window.ready === true, null, { timeout: 30000 });

  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });

  for (const t of TIMES) {
    await page.evaluate((time) => window.renderAt(time), t);
    const name = `t-${t.toFixed(2).padStart(5, "0")}.png`;
    await page.screenshot({
      path: path.join(OUT_DIR, name),
      type: "png",
      animations: "disabled"
    });
    console.log(path.join(OUT_DIR, name));
  }

  await browser.close();
})();
