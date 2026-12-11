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
const FPS = 30;
const DURATION = 52;
const PREVIEW = process.env.PREVIEW === "1";
const SCALE = PREVIEW ? 1 : 2;
const FRAMES_DIR = process.env.FRAMES_DIR || `/tmp/opencode/waitimo-spark-${PREVIEW ? "720" : "4k"}`;
const OUT = path.join(ROOT, PREVIEW ? "preview-720.mp4" : "waitimo-launch-52s-4k.mp4");
const WAV = path.join(ROOT, "soundtrack.wav");

(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: CHROME,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--force-color-profile=srgb"]
  });
  const page = await browser.newPage({
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: SCALE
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
    "-i", path.join(FRAMES_DIR, "%05d.jpg")
  ];
  const hasAudio = fs.existsSync(WAV);
  if (hasAudio) args.push("-i", WAV);
  args.push(
    "-c:v", "libx264",
    "-profile:v", "high",
    "-level", "5.1",
    "-preset", "medium",
    "-crf", "18",
    "-pix_fmt", "yuv420p",
    "-color_primaries", "bt709",
    "-color_trc", "bt709",
    "-colorspace", "bt709"
  );
  if (hasAudio) args.push("-af", "volume=-1.0dB", "-c:a", "aac", "-b:a", "192k", "-ar", "48000");
  args.push("-shortest", "-movflags", "+faststart", OUT);

  const ff = spawnSync("ffmpeg", args, { stdio: "inherit" });
  if (ff.status !== 0) process.exit(ff.status || 1);
  console.log("wrote", OUT);
})();
