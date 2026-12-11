import type {
  ComputerClickKind,
  ComputerController,
  ComputerFrame,
  ComputerSnapshot,
  ComputerStreamTarget,
} from "../../../../rockbot/computer/types";
import { imageBytesToDataUrl } from "../v16/media";
import type { ComputerConfig } from "./config";

export interface ComputerDesktopSandbox {
  readonly sandboxId: string;
  readonly display: string;
  env?: Record<string, string>;
  commands: {
    run(
      command: string,
      options?: {
        timeoutMs?: number;
        background?: boolean;
        envs?: Record<string, string>;
      },
    ): Promise<{ stdout: string; stderr: string; exitCode: number }>;
  };
  screenshot(): Promise<Uint8Array>;
  getScreenSize(): Promise<{ width: number; height: number }>;
  moveMouse(x: number, y: number): Promise<void>;
  leftClick(x: number, y: number): Promise<void>;
  doubleClick(x: number, y: number): Promise<void>;
  rightClick(x: number, y: number): Promise<void>;
  press(keys: string | string[]): Promise<void>;
  scroll(direction: "up" | "down", amount: number): Promise<void>;
  wait(ms: number): Promise<void>;
  setTimeout(ms: number): Promise<void>;
  pause(): Promise<unknown>;
  kill(): Promise<unknown>;
  accessibilityTree?(): Promise<string | null>;
  typeText?(text: string): Promise<void>;
  stream: {
    start(options?: { requireAuth?: boolean }): Promise<void>;
    stop(): Promise<void>;
    getAuthKey(): string;
    headers?: Record<string, string>;
    getUrl(options?: {
      authKey?: string;
      viewOnly?: boolean;
      autoConnect?: boolean;
      resize?: "off" | "scale" | "remote";
    }): string;
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
  });
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function browserCandidates(browser: ComputerConfig["browser"]): string[] {
  return browser === "chromium"
    ? ["rocko-chromium", "chromium", "chromium-browser"]
    : ["rocko-chrome", "google-chrome", "google-chrome-stable"];
}

function browserDesktopEntry(browser: ComputerConfig["browser"]): string {
  return browser === "chromium" ? "chromium.desktop" : "google-chrome.desktop";
}

function looksLikeChrome(value: string): boolean {
  return /chrome|chromium/i.test(value);
}

function largestWindowScript(): string {
  return [
    "ROCKO_WINDOW=",
    "_best=0",
    "for cls in google-chrome Google-chrome chromium Chromium; do",
    '  for id in $(xdotool search --onlyvisible --class "$cls" 2>/dev/null); do',
    '    eval "$(xdotool getwindowgeometry --shell "$id" 2>/dev/null)" 2>/dev/null || continue',
    '    _area=$(( ${WIDTH:-0} * ${HEIGHT:-0} ))',
    '    if [ "$_area" -gt "$_best" ]; then _best=$_area; ROCKO_WINDOW=$id; fi',
    "  done",
    "done",
  ].join("\n");
}

export class ComputerSessionController implements ComputerController {
  private launched = false;
  private streamUrl: string | null = null;
  private lastExtendedAt = 0;
  private browserCommand: string | null = null;
  private browserLaunchName: string | null = null;
  private browserLabel: string | null = null;
  private frameScale = { x: 1, y: 1 };
  private screenCache: { width: number; height: number } | null = null;

  constructor(
    private readonly sandbox: ComputerDesktopSandbox,
    readonly sessionId: string,
    private readonly config: ComputerConfig,
  ) {}

  get sandboxId(): string {
    return this.sandbox.sandboxId;
  }

  async acquire(): Promise<ComputerSnapshot> {
    await this.ensureLaunched();
    return {
      sessionId: this.sessionId,
      status: "live",
      startedAt: Date.now(),
      expiresAt: Date.now() + this.config.timeoutMs,
    };
  }

  async streamTarget(): Promise<ComputerStreamTarget> {
    await this.ensureLaunched();
    const page = new URL(await this.ensureStream());
    const wsUrl =
      page.protocol === "wss:" || page.protocol === "ws:"
        ? page.toString()
        : `${page.protocol === "https:" ? "wss:" : "ws:"}//${page.host}/websockify`;
    return {
      wsUrl,
      password: this.sandbox.stream.getAuthKey(),
      ...(this.sandbox.stream.headers
        ? { headers: this.sandbox.stream.headers }
        : {}),
    };
  }

  async accessibilityTree(): Promise<string | null> {
    return this.sandbox.accessibilityTree
      ? this.sandbox.accessibilityTree()
      : null;
  }

  async pageTitle(): Promise<string | null> {
    const result = await this.run(
      `${largestWindowScript()}\n[ -n \"$ROCKO_WINDOW\" ] || exit 1\nxdotool getwindowname \"$ROCKO_WINDOW\" 2>/dev/null`,
      3_000,
    ).catch(() => null);
    const title = result?.stdout.trim();
    return title && !/^(?:xfwm4|desktop)$/i.test(title) ? title : null;
  }

  async browserName(): Promise<string | null> {
    return this.browserLabel ?? this.browserCommand;
  }

  async screenSize(): Promise<{ width: number; height: number }> {
    if (this.screenCache) return this.screenCache;
    const size = await this.sandbox.getScreenSize();
    this.screenCache = size;
    return size;
  }

  async screenshot(): Promise<Uint8Array> {
    await this.touch();
    return this.sandbox.screenshot();
  }

  async screenshotDataUrl(): Promise<ComputerFrame> {
    const [bytes, screen] = await Promise.all([
      this.screenshot(),
      this.screenSize().catch(() => ({
        width: this.config.resolution[0],
        height: this.config.resolution[1],
      })),
    ]);
    const rendered = await imageBytesToDataUrl(bytes, 1024);
    if (!rendered) throw new Error("The screen capture could not be encoded.");
    const width = rendered.renderedWidth || rendered.width;
    const height = rendered.renderedHeight || rendered.height;
    this.frameScale = {
      x: screen.width / Math.max(1, width),
      y: screen.height / Math.max(1, height),
    };
    return {
      dataUrl: rendered.dataUrl,
      width,
      height,
      screenWidth: screen.width,
      screenHeight: screen.height,
    };
  }

  async open(url: string): Promise<void> {
    await this.ensureLaunched();
    await this.touch();
    const focused =
      (await this.focusBrowser()) || (await this.waitForBrowser(1_800));
    if (!focused) {
      await this.launchBrowser(url);
      const started = await this.waitForBrowser(12_000);
      if (!started) {
        throw new Error("The browser did not start in time.");
      }
      const ready = await this.waitForPageReady(null, 10_000);
      if (!ready.loaded || ready.error) {
        throw new Error(this.pageFailure(url, ready.title));
      }
      return;
    }

    const previousTitle = await this.pageTitle().catch(() => null);
    await this.navigate(url);
    let ready = await this.waitForPageReady(previousTitle, 7_000);
    if (!ready.loaded) {
      await this.navigate(url);
      ready = await this.waitForPageReady(previousTitle, 7_000);
    }
    if (!ready.loaded) {
      await this.restartBrowser(url);
      ready = await this.waitForPageReady(null, 12_000);
    }
    if (!ready.loaded || ready.error) {
      throw new Error(this.pageFailure(url, ready.title));
    }
  }

  private pageFailure(url: string, title: string | null): string {
    const detail = title ? ` It stayed on "${title}".` : "";
    return `The browser could not load ${url}.${detail}`;
  }

  private pasteScript(text: string): string {
    const quoted = shellQuote(text);
    return [
      "if command -v xclip >/dev/null 2>&1; then",
      `  printf %s ${quoted} | xclip -selection clipboard -in >/dev/null 2>&1`,
      "  xdotool key --clearmodifiers ctrl+v",
      "else",
      `  xdotool type --delay 8 -- ${quoted}`,
      "fi",
    ].join("\n");
  }

  private async typeText(text: string): Promise<void> {
    if (this.sandbox.typeText) {
      await this.sandbox.typeText(text);
      return;
    }
    const result = await this.run(this.pasteScript(text), 20_000);
    if (!result || result.exitCode !== 0) {
      throw new Error("The text could not be typed into the browser.");
    }
  }

  private async navigate(url: string): Promise<void> {
    const result = await this.run(
      [
        "xdotool key --clearmodifiers ctrl+l",
        "xdotool key --clearmodifiers Delete",
        this.pasteScript(url),
        "xdotool key --clearmodifiers Return",
      ].join("\n"),
      20_000,
    );
    if (!result || result.exitCode !== 0) {
      throw new Error(`The browser could not navigate to ${url}.`);
    }
  }

  private async waitForPageReady(
    previousTitle: string | null,
    timeoutMs: number,
  ): Promise<{ loaded: boolean; title: string | null; error: boolean }> {
    const iterations = Math.max(4, Math.ceil(timeoutMs / 250));
    const result = await this.run(
      `${largestWindowScript()}
[ -n "$ROCKO_WINDOW" ] || exit 1
PREV=${shellQuote(previousTitle ?? "")}
i=0
while [ $i -lt ${iterations} ]; do
  TITLE=$(xdotool getwindowname "$ROCKO_WINDOW" 2>/dev/null || true)
  case "$TITLE" in
    ""|"New Tab"|"about:blank"|"Untitled"|*"Loading..."*|*"loading..."*) ;;
    *)
      if [ -z "$PREV" ] || [ "$TITLE" != "$PREV" ]; then printf '%s' "$TITLE"; exit 0; fi
      ;;
  esac
  sleep 0.25
  i=$((i+1))
done
TITLE=$(xdotool getwindowname "$ROCKO_WINDOW" 2>/dev/null || true)
printf '%s' "$TITLE"
[ -n "$TITLE" ] && exit 0
exit 1`,
      timeoutMs + 3_000,
    );
    const title = result?.stdout.trim() || null;
    const loading = !title || /^(?:new tab|about:blank|untitled|loading)/i.test(title);
    const error = Boolean(
      title &&
        /(?:can.t be reached|site can.t be reached|not available|err_[a-z0-9_]+|problem loading|no internet|connection (?:reset|refused|timed out)|took too long to respond)/i.test(
          title,
        ),
    );
    return {
      loaded: Boolean(result && result.exitCode === 0 && !loading && !error),
      title,
      error,
    };
  }

  private async restartBrowser(url?: string): Promise<void> {
    await this.run(
      "pkill -f 'google-chrome|chromium' >/dev/null 2>&1 || true",
      5_000,
    );
    await sleep(500);
    await this.launchBrowser(url);
    await this.waitForBrowser(12_000);
    if (this.config.cleanDesktop) await this.prepareDesktop();
  }

  async moveMouse(x: number, y: number): Promise<void> {
    await this.touch();
    await this.sandbox.moveMouse(
      Math.round(x * this.frameScale.x),
      Math.round(y * this.frameScale.y),
    );
  }

  async click(x: number, y: number, kind: ComputerClickKind): Promise<void> {
    await this.touch();
    const realX = Math.round(x * this.frameScale.x);
    const realY = Math.round(y * this.frameScale.y);
    if (kind === "double") {
      await this.sandbox.doubleClick(realX, realY);
      return;
    }
    if (kind === "right") {
      await this.sandbox.rightClick(realX, realY);
      return;
    }
    await this.sandbox.leftClick(realX, realY);
  }

  async type(text: string): Promise<void> {
    await this.touch();
    await this.typeText(text);
  }

  async press(keys: string | string[]): Promise<void> {
    await this.touch();
    await this.sandbox.press(keys);
  }

  async scroll(direction: "up" | "down", amount: number): Promise<void> {
    await this.touch();
    await this.sandbox.scroll(direction, amount);
  }

  async wait(ms: number): Promise<void> {
    await this.sandbox.wait(ms);
  }

  async stop(): Promise<void> {
    this.streamUrl = null;
    await this.sandbox.stream.stop().catch(() => undefined);
    await this.sandbox.kill().catch(() => false);
  }

  async pause(): Promise<void> {
    this.streamUrl = null;
    await this.sandbox.stream.stop().catch(() => undefined);
    await this.sandbox.pause().catch(() => undefined);
  }

  private async touch(): Promise<void> {
    if (Date.now() - this.lastExtendedAt < 30_000) return;
    this.lastExtendedAt = Date.now();
    await this.sandbox.setTimeout(this.config.timeoutMs).catch(() => undefined);
  }

  private async run(
    command: string,
    timeoutMs: number,
  ): Promise<{ stdout: string; stderr: string; exitCode: number } | null> {
    try {
      const result = await this.sandbox.commands.run(command, { timeoutMs });
      return {
        stdout: result.stdout ?? "",
        stderr: result.stderr ?? "",
        exitCode: result.exitCode,
      };
    } catch (error) {
      const record = error as {
        exitCode?: unknown;
        stdout?: unknown;
        stderr?: unknown;
      };
      if (typeof record.exitCode === "number") {
        return {
          stdout: typeof record.stdout === "string" ? record.stdout : "",
          stderr: typeof record.stderr === "string" ? record.stderr : "",
          exitCode: record.exitCode,
        };
      }
      return null;
    }
  }

  private async selectBrowser(): Promise<{
    command: string;
    launchName: string;
    label: string;
  }> {
    if (this.browserCommand) {
      return {
        command: this.browserCommand,
        launchName: this.browserLaunchName ?? this.browserCommand,
        label: this.browserLabel ?? this.browserCommand,
      };
    }
    const candidates = browserCandidates(this.config.browser);
    const probe = await this.run(
      `for b in ${candidates.map(shellQuote).join(" ")}; do p=$(command -v "$b" 2>/dev/null) && echo "$p" && exit 0; done; exit 1`,
      10_000,
    );
    const path = probe?.stdout.trim().split("\n").find(Boolean);
    if (!path) {
      throw new Error(
        `${this.config.browser === "chromium" ? "Chromium" : "Google Chrome"} is not installed in the computer sandbox. Rebuild the computer sandbox image.`,
      );
    }
    this.browserCommand = path;
    this.browserLaunchName = path.split("/").pop() || path;
    const version = await this.run(`${shellQuote(path)} --version 2>/dev/null`, 5_000);
    this.browserLabel = version?.stdout.trim() || this.browserLaunchName;
    return {
      command: this.browserCommand,
      launchName: this.browserLaunchName,
      label: this.browserLabel,
    };
  }

  private async focusBrowser(): Promise<boolean> {
    const result = await this.run(
      `${largestWindowScript()}\n[ -n "$ROCKO_WINDOW" ] || exit 1\nxdotool windowactivate "$ROCKO_WINDOW" 2>/dev/null || xdotool windowactivate --sync "$ROCKO_WINDOW" 2>/dev/null || true`,
      4_000,
    );
    return result?.exitCode === 0;
  }

  private async activeBrowserLabel(): Promise<string | null> {
    const result = await this.run(
      'id=$(xdotool getactivewindow 2>/dev/null) || exit 1; [ -n "$id" ] || exit 1; xprop -id "$id" WM_CLASS 2>/dev/null',
      3_000,
    );
    if (result?.exitCode !== 0) return null;
    return result.stdout.trim() || null;
  }

  private async ensureLaunched(): Promise<void> {
    if (this.launched) {
      await this.touch();
      return;
    }
    await this.sandbox.setTimeout(this.config.timeoutMs).catch(() => undefined);
    await this.sandbox.stream.stop().catch(() => undefined);
    await this.selectBrowser();
    await this.run(
      `command -v xdg-settings >/dev/null 2>&1 && xdg-settings set default-web-browser ${shellQuote(browserDesktopEntry(this.config.browser))} >/dev/null 2>&1 || true`,
      4_000,
    );
    await this.run(
      [
        "if command -v sudo >/dev/null 2>&1; then",
        "  sudo -n mkdir -p /etc/opt/chrome/policies/managed >/dev/null 2>&1 || true",
        "  printf '%s' '{\"CommandLineFlagSecurityWarningsEnabled\": false}' | sudo -n tee /etc/opt/chrome/policies/managed/rocko.json >/dev/null 2>&1 || true",
        "fi",
      ].join("\n"),
      5_000,
    );
    let focused = await this.focusBrowser();
    if (!focused) {
      await this.run("pkill -f 'google-chrome|chromium' >/dev/null 2>&1 || true", 5_000);
      await sleep(500);
      await this.launchBrowser();
      focused = await this.waitForBrowser(12_000);
    }
    const active = await this.activeBrowserLabel();
    if (active && !looksLikeChrome(active)) {
      await this.run("pkill -f 'google-chrome|chromium' >/dev/null 2>&1 || true", 5_000);
      await sleep(500);
      await this.launchBrowser();
      await this.waitForBrowser(12_000);
      const retry = await this.activeBrowserLabel();
      if (retry && !looksLikeChrome(retry)) {
        throw new Error(
          `The computer could not focus ${this.config.browser === "chromium" ? "Chromium" : "Google Chrome"}. Firefox and other browsers are disabled for computer use.`,
        );
      }
    }
    if (this.config.cleanDesktop) await this.prepareDesktop();
    this.launched = true;
    this.lastExtendedAt = Date.now();
  }

  private async prepareDesktop(): Promise<void> {
    await this.run(
      "pkill xfce4-panel >/dev/null 2>&1 || true; pkill xfdesktop >/dev/null 2>&1 || true; true",
      5_000,
    );
    await sleep(400);
    const [width, height] = this.config.resolution;
    await this.run(
      `${largestWindowScript()}
[ -n "$ROCKO_WINDOW" ] || exit 1
for cls in google-chrome Google-chrome chromium Chromium; do
  for id in $(xdotool search --onlyvisible --class "$cls" 2>/dev/null); do
    [ "$id" = "$ROCKO_WINDOW" ] && continue
    xdotool windowclose "$id" >/dev/null 2>&1 || true
  done
done
xdotool windowactivate "$ROCKO_WINDOW" >/dev/null 2>&1 || true
# Never fullscreen: X11 fullscreen hides Chrome's tab strip, which strands the
# user on one tab. Fit the window to the framebuffer instead.
xdotool windowstate --remove fullscreen "$ROCKO_WINDOW" >/dev/null 2>&1 || true
xdotool windowsize "$ROCKO_WINDOW" ${width} ${height} >/dev/null 2>&1 || true
xdotool windowmove "$ROCKO_WINDOW" 0 0 >/dev/null 2>&1 || true`,
      8_000,
    );
  }

  private async launchBrowser(url?: string): Promise<void> {
    if (!this.browserCommand) await this.selectBrowser();
    if (!this.browserCommand) throw new Error("Chrome is not installed.");
    const [width, height] = this.config.resolution;
    const args = [
      "--no-sandbox",
      // Chrome only shows the "unsupported flag" infobar outside test mode;
      // the sandbox is already isolated at the VM level.
      "--test-type",
      "--lang=en-US",
      "--accept-lang=en-US,en",
      "--disable-dev-shm-usage",
      "--disable-gpu",
      "--ozone-platform=x11",
      "--start-maximized",
      `--window-size=${width},${height}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-infobars",
      "--enable-unsafe-swiftshader",
      "--disable-background-networking",
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      "--disable-component-update",
      "--disable-default-apps",
      "--force-renderer-accessibility=complete",
      "--disable-sync",
      "--no-pings",
      "--metrics-recording-only",
      "--user-data-dir=/home/user/.config/google-chrome",
      ...(url ? [shellQuote(url)] : []),
    ];
    await this.sandbox.commands.run(
      `${shellQuote(this.browserCommand)} ${args.join(" ")} >> /tmp/rocko-chrome.log 2>&1`,
      {
        background: true,
        timeoutMs: 15_000,
        envs: {
          DISPLAY: this.sandbox.display,
          ACCESSIBILITY_ENABLED: "1",
          LANG: "en_US.UTF-8",
          LANGUAGE: "en_US:en",
          LC_ALL: "en_US.UTF-8",
          ...(this.sandbox.env ?? {}),
        },
      },
    );
  }

  private async waitForBrowser(timeoutMs: number): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await this.focusBrowser()) {
        const active = await this.activeBrowserLabel();
        if (!active || looksLikeChrome(active)) return true;
      }
      await sleep(450);
    }
    return false;
  }

  private async ensureStream(): Promise<string> {
    if (this.streamUrl) return this.streamUrl;
    try {
      await this.sandbox.stream.start({ requireAuth: true });
    } catch {
      await this.sandbox.stream.stop().catch(() => undefined);
      await this.sandbox.stream.start({ requireAuth: true });
    }
    const authKey = this.sandbox.stream.getAuthKey();
    this.streamUrl = this.sandbox.stream.getUrl({
      authKey,
      viewOnly: true,
      autoConnect: true,
      resize: "scale",
    });
    return this.streamUrl;
  }
}
