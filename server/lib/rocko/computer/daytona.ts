import type { Sandbox } from "@daytona/sdk/v2";
import type { ComputerConfig } from "./config";
import type { ComputerDesktopSandbox } from "./controller";
import { daytonaApiKey, daytonaV2 } from "../../daytona/client";
import {
  daytonaComputerSandbox,
  daytonaVncUrl,
  stopDaytonaSandbox,
} from "../../sandbox/daytona";

const DISPLAY = ":99";
const WORKSPACE = "/workspace";

function desktopResolution(width: number, height: number): {
  width: number;
  height: number;
} {
  if (width >= 1600 || height >= 900) return { width: 1920, height: 1080 };
  if (width >= 1200 || height >= 700) return { width: 1280, height: 720 };
  return { width: 1024, height: 768 };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

interface A11yNode {
  role: string;
  name: string;
  value?: string;
  bounds: { x: number; y: number; width: number; height: number };
  states: readonly string[];
  children?: readonly A11yNode[];
}

function formatAccessibilityTree(
  node: A11yNode,
  depth: number,
  lines: string[],
): void {
  if (lines.length >= 90) return;
  const name = node.name.trim().replace(/\s+/g, " ").slice(0, 90);
  const value = node.value
    ? ` value="${node.value.replace(/\s+/g, " ").slice(0, 60)}"`
    : "";
  const bounds = node.bounds;
  const states = node.states.length
    ? ` [${node.states.filter((s) => s !== "showing").slice(0, 4).join(",")}]`
    : "";
  lines.push(
    `${"  ".repeat(depth)}${node.role}${name ? ` "${name}"` : ""}${value} @(${bounds.x},${bounds.y},${bounds.width},${bounds.height})${states}`,
  );
  for (const child of node.children ?? []) {
    formatAccessibilityTree(child, depth + 1, lines);
    if (lines.length >= 90) return;
  }
}

export class DaytonaComputerSandbox implements ComputerDesktopSandbox {
  readonly display = DISPLAY;
  readonly sandboxId: string;
  env: Record<string, string> = {};
  private desktopReady: Promise<void> | null = null;
  private browserReady: Promise<void> | null = null;
  private streamUrl: string | null = null;
  private frameScale = 1;

  constructor(
    private readonly owner: string,
    private readonly sandbox: Sandbox,
    private readonly config: ComputerConfig,
  ) {
    this.sandboxId = sandbox.id;
  }

  readonly commands = {
    run: (
      command: string,
      options?: {
        timeoutMs?: number;
        background?: boolean;
        envs?: Record<string, string>;
      },
    ) => this.run(command, options),
  };

  readonly stream = {
    start: () => this.startStream(),
    stop: async () => undefined,
    getAuthKey: () => "",
    getUrl: () => this.streamUrl ?? "",
    headers: { Authorization: `Bearer ${daytonaApiKey()}` },
  };

  /** A signed public link for a port served inside this sandbox. */
  async signedPreview(port: number): Promise<string> {
    const link = await this.sandbox.ports.signedPreviewLink(port, {
      expiresInSeconds: 7 * 24 * 60 * 60,
    });
    return link.url;
  }

  async accessibilityTree(): Promise<string | null> {
    await this.ensureDesktop();
    const tree = await this.sandbox.computerUse.a11y
      .tree({ scope: "all", maxDepth: 7 })
      .catch(() => null);
    if (!tree?.root) return null;
    const browser = this.findBrowserNode(tree.root);
    const scaled = this.scaleNode(browser ?? tree.root);
    const lines: string[] = [];
    formatAccessibilityTree(scaled, 0, lines);
    const text = lines.join("\n").trim();
    return text ? text.slice(0, 7_000) : null;
  }

  private findBrowserNode(node: A11yNode): A11yNode | null {
    if (
      node.role === "application" &&
      /google chrome|chromium/i.test(node.name)
    ) {
      return node;
    }
    for (const child of node.children ?? []) {
      const found = this.findBrowserNode(child);
      if (found) return found;
    }
    return null;
  }

  private scaleNode(node: A11yNode): A11yNode {
    return {
      ...node,
      bounds: {
        x: Math.round(node.bounds.x * this.frameScale),
        y: Math.round(node.bounds.y * this.frameScale),
        width: Math.round(node.bounds.width * this.frameScale),
        height: Math.round(node.bounds.height * this.frameScale),
      },
      children: (node.children ?? []).map((child) => this.scaleNode(child)),
    };
  }

  async screenshot(): Promise<Uint8Array> {
    await this.ensureDesktop();
    const screen = await this.getScreenSize();
    this.frameScale = Math.min(1, 1024 / Math.max(1, screen.width));
    const shot = await this.sandbox.computerUse.screen.screenshot({
      format: "jpeg",
      quality: 75,
      scale: this.frameScale,
    });
    return Buffer.from(shot.screenshot, "base64");
  }

  async getScreenSize(): Promise<{ width: number; height: number }> {
    await this.ensureDesktop();
    const info = await this.sandbox.computerUse.display.info();
    const display =
      info.displays.find((entry) => entry.isActive) ?? info.displays[0];
    if (!display) throw new Error("The Daytona desktop has no display.");
    return { width: display.width, height: display.height };
  }

  async moveMouse(x: number, y: number): Promise<void> {
    await this.ensureDesktop();
    await this.sandbox.computerUse.mouse.move({ x, y });
  }

  async leftClick(x: number, y: number): Promise<void> {
    await this.ensureDesktop();
    await this.sandbox.computerUse.mouse.click({ x, y, button: "left" });
  }

  async doubleClick(x: number, y: number): Promise<void> {
    await this.ensureDesktop();
    await this.sandbox.computerUse.mouse.click({
      x,
      y,
      button: "left",
      double: true,
    });
  }

  async rightClick(x: number, y: number): Promise<void> {
    await this.ensureDesktop();
    await this.sandbox.computerUse.mouse.click({ x, y, button: "right" });
  }

  async press(keys: string | string[]): Promise<void> {
    await this.ensureDesktop();
    const list = (Array.isArray(keys) ? keys : [keys])
      .map((key) => String(key).trim().toLowerCase())
      .filter(Boolean);
    if (list.length === 0) return;
    if (list.length > 1) {
      await this.sandbox.computerUse.keyboard.hotkey({
        keys: list.join("+"),
      });
      return;
    }
    await this.sandbox.computerUse.keyboard.key({ key: list[0] as string });
  }

  async typeText(text: string): Promise<void> {
    await this.ensureDesktop();
    await this.sandbox.computerUse.keyboard.type({ text });
  }

  async scroll(direction: "up" | "down", amount: number): Promise<void> {
    await this.ensureDesktop();
    const position = await this.sandbox.computerUse.mouse.position();
    await this.sandbox.computerUse.mouse.scroll({
      x: position.x,
      y: position.y,
      direction,
      amount: Math.max(1, Math.min(20, Math.round(amount))),
    });
  }

  async wait(ms: number): Promise<void> {
    await sleep(ms);
  }

  async setTimeout(): Promise<void> {
    return;
  }

  async pause(): Promise<void> {
    await this.sandbox.process
      .run("pkill -f 'google-chrome|chromium' >/dev/null 2>&1 || true", {
        timeoutSeconds: 15,
      })
      .catch(() => undefined);
    await this.sandbox.computerUse.stop().catch(() => undefined);
    await daytonaV2()
      .pause(this.sandbox, { timeoutSeconds: 120 })
      .catch(() => undefined);
  }

  async kill(): Promise<void> {
    await stopDaytonaSandbox(this.owner).catch(() => undefined);
  }

  private ensureDesktop(): Promise<void> {
    if (!this.desktopReady) {
      this.desktopReady = this.startDesktop().catch((error) => {
        this.desktopReady = null;
        throw error;
      });
    }
    return this.desktopReady;
  }

  private async startDesktop(): Promise<void> {
    if (!this.browserReady) {
      this.browserReady = this.prepareBrowser().catch((error) => {
        this.browserReady = null;
        throw error;
      });
    }
    await this.browserReady;
    await this.ensureStarted();
    const wanted = desktopResolution(
      this.config.resolution[0],
      this.config.resolution[1],
    );
    const status = await this.sandbox.computerUse.status().catch(() => null);
    if (status?.status === "active") {
      const info = await this.sandbox.computerUse.display.info();
      const display =
        info.displays.find((entry) => entry.isActive) ?? info.displays[0];
      if (
        display &&
        (display.width !== wanted.width || display.height !== wanted.height)
      ) {
        await this.sandbox.computerUse.restart({ resolution: wanted });
      }
    } else {
      await this.clearStaleDesktop();
      try {
        await this.sandbox.computerUse.start({ resolution: wanted });
      } catch {
        // A leftover X lock or a half-started session makes the first attempt
        // fail with "the window manager did not claim the screen". Clean up and
        // restart once before giving up.
        await this.clearStaleDesktop();
        await this.sandbox.computerUse
          .restart({ resolution: wanted })
          .catch(() => undefined);
      }
    }

    let active = await this.waitForDesktop(30_000);
    if (!active) {
      await this.clearStaleDesktop();
      await this.sandbox.computerUse
        .restart({ resolution: wanted })
        .catch(() => undefined);
      active = await this.waitForDesktop(30_000);
    }
    if (!active) {
      const log = await this.sandbox.process
        .run("tail -n 25 /tmp/wm.err 2>/dev/null || true", {
          timeoutSeconds: 15,
        })
        .catch(() => null);
      const detail = log?.stdout.trim();
      throw new Error(
        `The desktop did not start${detail ? `: ${detail.slice(0, 400)}` : "."}`,
      );
    }
    const info = await this.sandbox.computerUse.display.info();
    const display =
      info.displays.find((entry) => entry.isActive) ?? info.displays[0];
    if (display) this.config.resolution = [display.width, display.height];
    await this.captureDesktopEnv();
  }

  /**
   * A previous attempt can leave a stale X lock or a half-dead XFCE session
   * behind, which makes Daytona's window manager give up after 20 seconds.
   */
  private async clearStaleDesktop(): Promise<void> {
    await this.sandbox.process
      .run(
        [
          "pkill -9 -f 'xfce4-session' >/dev/null 2>&1 || true",
          "pkill -9 -f 'xfwm4' >/dev/null 2>&1 || true",
          "pkill -9 -f 'Xvfb :99' >/dev/null 2>&1 || true",
          "rm -f /tmp/.X99-lock /tmp/.X11-unix/X99 >/dev/null 2>&1 || true",
          "true",
        ].join("\n"),
        { timeoutSeconds: 20 },
      )
      .catch(() => undefined);
    await sleep(500);
  }

  private async waitForDesktop(timeoutMs: number): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const next = await this.sandbox.computerUse.status().catch(() => null);
      if (next?.status === "active") return true;
      await sleep(400);
    }
    return false;
  }

  private async captureDesktopEnv(): Promise<void> {
    const result = await this.sandbox.process
      .run(
        "P=$(pgrep -f xfce4-session | head -1); [ -n \"$P\" ] || exit 0; tr '\\0' '\\n' < /proc/$P/environ | grep -E 'DBUS_SESSION_BUS_ADDRESS|XAUTHORITY' || true",
        { timeoutSeconds: 15 },
      )
      .catch(() => null);
    const env: Record<string, string> = {};
    for (const line of (result?.stdout ?? "").split("\n")) {
      const index = line.indexOf("=");
      if (index <= 0) continue;
      const key = line.slice(0, index);
      const value = line.slice(index + 1);
      if (key === "DBUS_SESSION_BUS_ADDRESS" || key === "XAUTHORITY") {
        env[key] = value;
      }
    }
    this.env = env;
  }

  private async ensureStarted(): Promise<void> {
    await this.sandbox.refreshData();
    if (this.sandbox.state === "started") return;
    if (this.sandbox.state === "paused") {
      await daytonaV2().resume(this.sandbox, { timeoutSeconds: 120 });
      return;
    }
    if (this.sandbox.state === "stopped" || this.sandbox.state === "unknown") {
      await daytonaV2().start(this.sandbox, { timeoutSeconds: 120 });
    }
  }

  private async prepareBrowser(): Promise<void> {
    await this.ensureStarted();
    await this.sandbox.process.run(
      `mkdir -p /home/user/.config ${WORKSPACE}/home && test -d /home/user/.config`,
      { timeoutSeconds: 20 },
    );
    const probe = await this.sandbox.process.run(
      "command -v google-chrome || true; command -v chromium || true",
      { timeoutSeconds: 20 },
    );
    const hasChrome = /\bgoogle-chrome\b/.test(probe.stdout);
    const hasChromium = /\bchromium\b/.test(probe.stdout);
    if (hasChromium && !hasChrome) this.config.browser = "chromium";
    if (probe.stdout.trim()) {
      const xtools = await this.sandbox.process.run(
        "command -v xdotool && command -v xclip && command -v xprop || true",
        { timeoutSeconds: 20 },
      );
      if (
        !xtools.stdout.includes("xdotool") ||
        !xtools.stdout.includes("xclip") ||
        !xtools.stdout.includes("xprop")
      ) {
        await this.sandbox.process.run(
          "apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends xdotool x11-utils xclip xdg-utils procps",
          { timeoutSeconds: 300, executionTimeoutSeconds: 300 },
        );
      }
      return;
    }
    const chrome = await this.sandbox.process.run(
      [
        "apt-get update -qq",
        "wget -q -O /tmp/google-chrome.deb https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb",
        "DEBIAN_FRONTEND=noninteractive apt-get install -y /tmp/google-chrome.deb xdotool x11-utils xclip xdg-utils fonts-liberation ca-certificates procps",
      ].join(" && "),
      { timeoutSeconds: 600, executionTimeoutSeconds: 600 },
    );
    if (chrome.exitCode === 0) return;
    const chromium = await this.sandbox.process.run(
      [
        "apt-get update -qq",
        "DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends chromium xdotool x11-utils xclip xdg-utils fonts-liberation ca-certificates procps",
      ].join(" && "),
      { timeoutSeconds: 600, executionTimeoutSeconds: 600 },
    );
    if (chromium.exitCode === 0) {
      this.config.browser = "chromium";
      return;
    }
    if (chromium.exitCode !== 0) {
      throw new Error(
        chromium.stderr.trim() ||
          chrome.stderr.trim() ||
          "A browser could not be installed in the Daytona sandbox.",
      );
    }
  }

  private async startStream(): Promise<void> {
    await this.ensureDesktop();
    if (!this.streamUrl) this.streamUrl = daytonaVncUrl(this.sandbox);
  }

  private async run(
    command: string,
    options?: {
      timeoutMs?: number;
      background?: boolean;
      envs?: Record<string, string>;
    },
  ): Promise<{ stdout: string; stderr: string; exitCode: number }> {
    await this.ensureDesktop();
    const env = { DISPLAY, ...(options?.envs ?? {}) };
    if (options?.background) {
      await this.sandbox.process.start(command, {
        cwd: WORKSPACE,
        env,
      });
      return { stdout: "", stderr: "", exitCode: 0 };
    }
    const seconds = Math.max(
      1,
      Math.ceil(Math.min(options?.timeoutMs ?? 60_000, 10 * 60_000) / 1000),
    );
    const result = await this.sandbox.process.run(command, {
      cwd: WORKSPACE,
      env,
      timeoutSeconds: seconds,
      executionTimeoutSeconds: seconds,
    });
    return {
      stdout: result.stdout,
      stderr: result.stderr,
      exitCode: result.exitCode ?? 1,
    };
  }
}

export async function createDaytonaComputerSandbox(input: {
  ownerKey: string;
  chatId: string;
  config: ComputerConfig;
}): Promise<DaytonaComputerSandbox> {
  const owner = `computer:${input.ownerKey}:${input.chatId}`;
  const sandbox = await daytonaComputerSandbox(owner);
  return new DaytonaComputerSandbox(owner, sandbox, input.config);
}

