const { spawnSync } = require("node:child_process");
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
const FPS = 60;
const DURATION = 8.2;
const FRAMES_DIR = process.env.FRAMES_DIR || "/tmp/opencode/waitimo-intro-720";
const OUT = path.join(ROOT, "waitimo-intro-draft-720p.mp4");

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

  fs.rmSync(FRAMES_DIR, { recursive: true, force: true });
  fs.mkdirSync(FRAMES_DIR, { recursive: true });

  const total = FPS * DURATION;
  const start = Date.now();
  for (let i = 0; i < total; i++) {
    const t = i / FPS;
    await page.evaluate((time) => window.renderAt(time), t);
    await page.screenshot({
      path: path.join(FRAMES_DIR, `${String(i).padStart(5, "0")}.jpg`),
      type: "jpeg",
      quality: 95,
      animations: "disabled"
    });
    if (i % 90 === 0 || i === total - 1) {
      const elapsed = ((Date.now() - start) / 1000).toFixed(1);
      console.log(`frame ${i + 1}/${total} (${t.toFixed(2)}s) ${elapsed}s`);
    }
  }

  await browser.close();

  const args = [
    "-y",
    "-framerate", String(FPS),
    "-i", path.join(FRAMES_DIR, "%05d.jpg"),
    "-c:v", "libx264",
    "-profile:v", "high",
    "-level", "4.1",
    "-preset", "medium",
    "-crf", "18",
    "-pix_fmt", "yuv420p",
    "-color_primaries", "bt709",
    "-color_trc", "bt709",
    "-colorspace", "bt709",
    "-movflags", "+faststart",
    OUT
  ];

  const ff = spawnSync("ffmpeg", args, { stdio: "inherit" });
  if (ff.status !== 0) process.exit(ff.status || 1);
  console.log("wrote", OUT);
})();
