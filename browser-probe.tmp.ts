import { writeFileSync } from "fs";
import { Daytona } from "@daytona/sdk";
import { startBrowser, browserView, stopBrowser } from "./server/lib/rocko/browser/session";

const owner = `probe-verify:${Date.now()}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const first = await startBrowser(owner);
  console.log("START", first.status, first.os, first.resolution);
  let shown = 0;
  const deadline = Date.now() + 300_000;
  while (Date.now() < deadline) {
    await sleep(2000);
    const view = browserView(owner);
    if (!view) break;
    for (; shown < view.logs.length; shown += 1) console.log("LOG", view.logs[shown]);
    if (view.status === "live" || view.status === "error") {
      console.log("FINAL", view.status, view.error ?? "", view.os, view.resolution);
      break;
    }
  }
  const view = browserView(owner);
  if (view?.status !== "live") {
    await stopBrowser(owner).catch(() => undefined);
    process.exit(1);
  }

  const d = new Daytona({ apiKey: process.env.DAYTONA_API_KEY });
  const sandboxes = await d.v2.list();
  const target = sandboxes
    .filter((s) => s.name.startsWith("rocko-browser-linux-") && s.state === "started")
    .sort((a, b) => (a.id < b.id ? 1 : -1))[0];
  if (!target) {
    console.error("no sandbox found");
    await stopBrowser(owner).catch(() => undefined);
    process.exit(1);
  }
  console.log("SANDBOX", target.id, target.region);

  const cmds = [
    "echo ENV_LANG=$LANG LC_ALL=$LC_ALL LANGUAGE=$LANGUAGE",
    "setxkbmap -query 2>&1",
    "xset q | grep -i -A1 'caps lock' | head -4",
    "fc-list | wc -l",
    "fc-match sans-serif; fc-match 'Helvetica'; fc-match 'Arial'",
    "xdotool search --onlyvisible --class 'google-chrome|Google-chrome' getwindowgeometry %@ 2>&1 | head -20",
    "ps -o comm= -C xfce4-panel 2>/dev/null | head -2; echo panel_done",
    "tail -n 8 /tmp/rocko-browser-chrome.log 2>/dev/null",
  ];
  for (const command of cmds) {
    const result = await target.process.run(command, { timeoutSeconds: 30, env: { DISPLAY: ":99", HOME: "/home/daytona" } as never });
    console.log(`CMD ${command}\n${result.stdout}${result.stderr}`);
  }
  const shot = await target.computerUse.screenshot.takeFullScreen();
  if (shot.screenshot) {
    writeFileSync("/tmp/rocko-browser-shot.png", Buffer.from(shot.screenshot, "base64"));
    console.log("SHOT /tmp/rocko-browser-shot.png", shot.sizeBytes);
  }
  await d.close();
  await stopBrowser(owner).catch(() => undefined);
  process.exit(0);
})().catch((error) => {
  console.error("FAIL", error);
  process.exit(1);
});
