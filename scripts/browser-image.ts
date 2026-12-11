/**
 * Build the golden macOS image for Rocko Browser.
 *
 * Creates a macOS VM, installs Chrome and the quiet-session defaults, stops it
 * and captures it as a named image. Publishing that image through
 * ROCKO_BROWSER_MACOS_IMAGE makes every browser start near-instant, because a
 * fresh private VM then boots with Chrome already installed.
 *
 * Usage:
 *   ROCKO_BROWSER_MACOS_RESERVATION=<id|new> npm run browser:image
 */
import { daytonaV2 } from "../server/lib/daytona/client";
import { daytonaMacosSandbox } from "../server/lib/sandbox/daytona";
import { provisionMacosBrowser } from "../server/lib/rocko/browser/session";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function env(name: string, fallback = ""): string {
  return (process.env[name] ?? "").trim() || fallback;
}

const imageName = env("ROCKO_BROWSER_GOLDEN_IMAGE", "rocko-browser-macos");
const baseImage = env("ROCKO_BROWSER_GOLDEN_BASE", "base-macos");

async function main(): Promise<void> {
  const sandbox = await daytonaMacosSandbox("golden", {
    image: baseImage,
    region: env("ROCKO_BROWSER_MACOS_REGION"),
    reservation: env("ROCKO_BROWSER_MACOS_RESERVATION"),
    fresh: true,
  });
  console.log(`sandbox ${sandbox.id} created; waiting for macOS…`);

  const deadline = Date.now() + 30 * 60_000;
  for (;;) {
    await sandbox.refreshData();
    if (sandbox.state === "started") break;
    if (sandbox.state === "error" || sandbox.state === "destroyed") {
      throw new Error(`sandbox ${sandbox.id} is ${sandbox.state}`);
    }
    if (Date.now() > deadline) throw new Error("macOS did not start in time");
    await sleep(3_000);
  }

  console.log("installing Chrome and applying the quiet-session defaults…");
  await provisionMacosBrowser(sandbox);

  console.log("stopping the VM so its disk can be captured…");
  await sandbox.stop({ timeoutSeconds: 600 });

  console.log("capturing the image…");
  const image = await sandbox.captureImage({ name: imageName });
  const ready = await daytonaV2().images.get(image.id, {
    wait: "ready",
    timeoutSeconds: 60 * 60,
  });
  const status = (ready as { status?: string }).status ?? "ready";
  console.log(`image ${ready.name ?? ready.id} (${ready.id}) ${status}`);

  console.log("deleting the build VM…");
  await sandbox.delete({ timeoutSeconds: 180 }).catch(() => undefined);

  console.log(
    `\nDone. Set this in the deployment:\n  ROCKO_BROWSER_MACOS_IMAGE=${ready.name ?? image.id}\n`,
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
