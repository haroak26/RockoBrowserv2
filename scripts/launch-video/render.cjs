const { chromium } = require("playwright");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = __dirname;
const CHROME =
  process.env.CHROME_PATH ||
  "/nix/store/qa9cnw4v5xkxyip6mb9kxqfq1z4x2dx1-chromium-138.0.7204.100/bin/chromium";
const FPS = 30;
const DURATION = 30;
const FRAMES_DIR = process.env.FRAMES_DIR || "/tmp/opencode/waitimo-frames";
const PREVIEW_DIR = "/tmp/opencode/waitimo-preview";
const OUT = path.join(ROOT, "waitimo-launch-30s.mp4");
const WAV = path.join(ROOT, "soundtrack.wav");

const previewTimes = [0.8, 1.8, 3.6, 5.2, 6.4, 7.9, 8.0, 8.5, 9.0, 9.5, 10.1, 10.9, 11.5, 12.5, 12.8, 13.4, 14.4, 15.6, 16.7, 17.9, 18.2, 18.5, 18.65, 19.8, 21.5, 22.9, 23.1, 23.3, 23.6, 24.2, 25.2, 25.8, 26.5, 27.4, 29.5];

(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: CHROME,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--force-color-profile=srgb"],
  });
  const page = await browser.newPage({
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1,
  });

  await page.goto("file://" + path.join(ROOT, "index.html"));
  await page.waitForFunction(() => window.ready === true, null, { timeout: 30000 });

  const preview = process.argv.includes("--preview");
  if (preview) {
    fs.mkdirSync(PREVIEW_DIR, { recursive: true });
    for (const t of previewTimes) {
      await page.evaluate((time) => window.renderAt(time), t);
      const file = path.join(PREVIEW_DIR, `t-${t.toFixed(1)}.png`);
      await page.screenshot({ path: file, animations: "disabled" });
      console.log("preview", file);
    }
    await browser.close();
    return;
  }

  fs.rmSync(FRAMES_DIR, { recursive: true, force: true });
  fs.mkdirSync(FRAMES_DIR, { recursive: true });

  const total = FPS * DURATION;
  const start = Date.now();
  for (let i = 0; i < total; i++) {
    const t = i / FPS;
    await page.evaluate((time) => window.renderAt(time), t);
    await page.screenshot({
      path: path.join(FRAMES_DIR, `${String(i).padStart(5, "0")}.png`),
      animations: "disabled",
    });
    if (i % 60 === 0 || i === total - 1) {
      const elapsed = ((Date.now() - start) / 1000).toFixed(1);
      console.log(`frame ${i + 1}/${total} (${t.toFixed(2)}s) ${elapsed}s`);
    }
  }

  await browser.close();

  const args = [
    "-y",
    "-framerate", String(FPS),
    "-i", path.join(FRAMES_DIR, "%05d.png"),
  ];
  const hasAudio = fs.existsSync(WAV);
  if (hasAudio) args.push("-i", WAV);
  args.push(
    "-c:v", "libx264",
    "-profile:v", "high",
    "-preset", "slow",
    "-crf", "17",
    "-pix_fmt", "yuv420p",
    "-color_primaries", "bt709",
    "-color_trc", "bt709",
    "-colorspace", "bt709"
  );
  if (hasAudio) args.push("-c:a", "aac", "-b:a", "192k", "-ar", "48000");
  args.push("-shortest", "-movflags", "+faststart", OUT);

  const ff = spawnSync("ffmpeg", args, { stdio: "inherit" });
  if (ff.status !== 0) process.exit(ff.status || 1);
  console.log("wrote", OUT);
})();
