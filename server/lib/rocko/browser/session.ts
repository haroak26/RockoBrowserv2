import { createHash } from "node:crypto";
import type { Resources, Sandbox } from "@daytona/sdk/v2";
import { daytonaApiKey, daytonaOwnerLabel, daytonaRegion, daytonaV2 } from "../../daytona/client";
import {
  daytonaLinuxSandbox,
  daytonaMacosSandbox,
  daytonaVncUrl,
} from "../../sandbox/daytona";
import { browserConfig, isBrowserConfigured, type BrowserOs } from "./config";

export type BrowserStatus = "starting" | "live" | "error" | "stopped";

export interface BrowserSessionView {
  status: BrowserStatus;
  sessionId: string;
  os: BrowserOs;
  /** Same-origin noVNC socket, proxied through the app. */
  path: string | null;
  /** Direct Daytona edge socket; lowest latency. */
  direct: string | null;
  password: string;
  frameUrl: string | null;
  resolution: [number, number];
  startedAt: number | null;
  logs: string[];
  error?: string;
}

export interface BrowserStreamTarget {
  wsUrl: string;
  headers: Record<string, string>;
}

interface ExecResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

interface BrowserRecord {
  ownerKey: string;
  sessionId: string;
  os: BrowserOs;
  sandbox: Sandbox | null;
  status: BrowserStatus;
  resolution: [number, number];
  direct: string | null;
  startedAt: number;
  lastUsedAt: number;
  logs: string[];
  error?: string;
  starting: Promise<void> | null;
  idleTimer: ReturnType<typeof setTimeout> | null;
}

const MAC_HOME = "/Users/lume";
const LINUX_HOME = "/home/user";
const DISPLAY = ":99";
const CHROME_DMG = "https://dl.google.com/chrome/mac/universal/stable/GGRO/googlechrome.dmg";
const CHROME_DEB = "https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb";
const CHROME_VERSIONS_API =
  "https://versionhistory.googleapis.com/v1/chrome/platforms/mac/channels/stable/versions?page_size=1";
const records = new Map<string, BrowserRecord>();

const MAC_ENV: Record<string, string> = {
  PATH: `/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:${MAC_HOME}/.local/bin`,
  HOME: MAC_HOME,
};
const LINUX_ENV: Record<string, string> = {
  PATH: "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
  HOME: LINUX_HOME,
  DISPLAY,
  LANG: "en_US.UTF-8",
  LANGUAGE: "en",
  LC_ALL: "en_US.UTF-8",
};

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function run(
  sandbox: Sandbox,
  command: string,
  timeoutSeconds = 120,
  env?: Record<string, string>,
): Promise<ExecResult> {
  try {
    const result = await sandbox.process.run(command, {
      ...(env ? { env } : {}),
      timeoutSeconds,
      executionTimeoutSeconds: timeoutSeconds,
    });
    return {
      stdout: result.stdout ?? "",
      stderr: result.stderr ?? "",
      exitCode: result.exitCode ?? 0,
    };
  } catch (error) {
    const detail = error as {
      exitCode?: unknown;
      stdout?: unknown;
      stderr?: unknown;
      message?: unknown;
    };
    if (typeof detail.exitCode === "number") {
      return {
        stdout: typeof detail.stdout === "string" ? detail.stdout : "",
        stderr: typeof detail.stderr === "string" ? detail.stderr : "",
        exitCode: detail.exitCode,
      };
    }
    return {
      stdout: "",
      stderr:
        typeof detail.message === "string" ? detail.message : String(error),
      exitCode: 1,
    };
  }
}

function browserSessionId(ownerKey: string): string {
  return `bws_${createHash("sha256").update(ownerKey).digest("hex").slice(0, 24)}`;
}

function clearIdle(record: BrowserRecord): void {
  if (record.idleTimer) {
    clearTimeout(record.idleTimer);
    record.idleTimer = null;
  }
}

function scheduleIdle(record: BrowserRecord): void {
  clearIdle(record);
  record.idleTimer = setTimeout(() => {
    record.idleTimer = null;
    void stopBrowser(record.ownerKey).catch(() => undefined);
  }, browserConfig().idleTimeoutMs);
  record.idleTimer.unref?.();
}

function touch(record: BrowserRecord): void {
  record.lastUsedAt = Date.now();
  scheduleIdle(record);
}

function log(record: BrowserRecord, message: string): void {
  const stamp = new Date().toISOString().slice(11, 19);
  record.logs.push(`${stamp}  ${message}`);
  if (record.logs.length > 60) record.logs.splice(0, record.logs.length - 60);
}

function regionLabel(region: string): string {
  const value = region.trim().toLowerCase();
  if (!value) return "your nearest Daytona region";
  if (value.includes("fra")) return "Frankfurt, Germany";
  if (value.includes("ash")) return "Ashburn, USA";
  if (value.includes("bos")) return "Boston, USA";
  if (value.includes("iad")) return "Washington DC, USA";
  if (value === "eu" || value.includes("eu-central")) return "Frankfurt, Germany";
  if (value === "us" || value === "us-east") return "US East";
  return region;
}

/** Frankfurt is closest to most Rocko users; Daytona exposes it as this ID. */
const DEFAULT_LINUX_REGION = "eu-central-fra-1";

function linuxCreateRegion(): string {
  const explicit = browserConfig().linuxRegion;
  if (explicit) return explicit;
  const target = daytonaRegion();
  if (target.split("-").length >= 3) return target;
  return DEFAULT_LINUX_REGION;
}

interface BrowserResources {
  cpu: number;
  cpuMax?: number;
  memory: number;
  memoryMax?: number;
  disk: number;
}

const FALLBACK_RESOURCES: BrowserResources = { cpu: 2, memory: 4, disk: 10 };
const RESOURCE_CACHE_MS = 10 * 60_000;
let resourceCache: { at: number; resources: BrowserResources } | null = null;

function envInt(name: string): number | null {
  const value = Number.parseInt((process.env[name] ?? "").trim(), 10);
  return Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * Size the Linux desktop to the largest sandbox the Daytona plan allows.
 * Chrome and the desktop scale with CPU and RAM, so a 2-core default is the
 * main reason the stream feels slow. Explicit env values win; the plan's
 * per-sandbox maximums are the default.
 */
async function browserLinuxResources(): Promise<BrowserResources> {
  const cpu = envInt("ROCKO_BROWSER_CPU");
  const memory = envInt("ROCKO_BROWSER_MEMORY");
  if (cpu || memory) {
    return {
      ...FALLBACK_RESOURCES,
      ...(cpu ? { cpu, cpuMax: cpu } : {}),
      ...(memory ? { memory, memoryMax: memory } : {}),
    };
  }
  if (resourceCache && Date.now() - resourceCache.at < RESOURCE_CACHE_MS) {
    return resourceCache.resources;
  }
  let resources = FALLBACK_RESOURCES;
  try {
    const limits = await daytonaV2().getLimits();
    const max = limits.sandboxResources;
    if (max && max.maxCores >= 1 && max.maxMemoryMib >= 1024) {
      const cores = Math.floor(max.maxCores);
      const gigabytes = Math.floor(max.maxMemoryMib / 1024);
      resources = {
        cpu: cores,
        cpuMax: cores,
        memory: gigabytes,
        memoryMax: gigabytes,
        disk: FALLBACK_RESOURCES.disk,
      };
    }
  } catch {
    // Keys without read:limits keep the conservative default.
  }
  resourceCache = { at: Date.now(), resources };
  return resources;
}

async function createLinuxBrowserSandbox(
  record: BrowserRecord,
  suffix: string,
): Promise<Sandbox> {
  const region = linuxCreateRegion();
  const label = regionLabel(region);
  log(record, `Welcome to ${label}`);
  log(record, "Clearing any sandbox from an earlier session");
  await cleanupOwnerSandboxes(record.ownerKey);
  const resources = await browserLinuxResources();
  log(
    record,
    `Starting a fresh Linux desktop in ${label} with ${resources.cpu} cores / ${resources.memory} GiB`,
  );
  const sandbox = await daytonaLinuxSandbox(
    `browser:${record.ownerKey}:${record.sessionId}-${suffix}`,
    {
      region,
      resources: resources as Resources,
      fresh: true,
      namePrefix: "rocko-browser-linux",
    },
  );
  if (sandbox.region && sandbox.region !== region) {
    log(record, `Region unavailable, running in ${regionLabel(sandbox.region)}`);
  }
  return sandbox;
}

function view(record: BrowserRecord): BrowserSessionView {
  return {
    status: record.status,
    sessionId: record.sessionId,
    os: record.os,
    path: null,
    direct: record.status === "live" ? record.direct : null,
    password: "",
    frameUrl: record.status === "live" ? "/api/browser/frame" : null,
    resolution: record.resolution,
    startedAt: record.startedAt,
    logs: [...record.logs],
    ...(record.error ? { error: record.error } : {}),
  };
}

function isMacUnavailable(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  if (
    typeof code === "string" &&
    /^(NO_ACTIVE_RESERVATION|NO_FREE_SLOT|MAC_DISK_FULL|NO_MAC_AVAILABLE|FEATURE_NOT_ENABLED|AUTO_RESERVE_LIMIT_REACHED|INSUFFICIENT_BALANCE|CHARGE_FAILED)$/.test(
      code,
    )
  ) {
    return true;
  }
  const message = error instanceof Error ? error.message : String(error);
  return /mac(?:os)?\b.*(reservation|unavailable|not enabled|no mac)|no active reservation|no mac available|feature_not_enabled/i.test(
    message,
  );
}

function describeMacError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return `macOS unavailable: ${message.slice(0, 200)}`;
}

/**
 * A full region ID (`us-east-ash-1`, `eu-central-fra-1`), not a geo group
 * (`eu`, `us`). Geo groups are rejected by the macOS create endpoint.
 */
function macosCreateRegion(): string {
  const explicit = browserConfig().macosRegion;
  if (explicit) return explicit;
  const target = daytonaRegion();
  return target.split("-").length >= 3 ? target : "";
}

let goldenImage: string | null = null;
let goldenCheckedAt = 0;

/**
 * Prefer the prebuilt browser image when it exists, so a fresh VM boots with
 * Chrome already installed instead of downloading it on every session.
 */
async function preferredMacosImage(configured: string): Promise<string> {
  if (configured !== "base-macos") return configured;
  if (Date.now() - goldenCheckedAt < 10 * 60_000) {
    return goldenImage ?? configured;
  }
  goldenCheckedAt = Date.now();
  try {
    const image = await daytonaV2().images.get("rocko-browser-macos");
    const status = (image as { status?: string }).status;
    goldenImage =
      status && status !== "ready"
        ? null
        : image.name ?? "rocko-browser-macos";
  } catch {
    goldenImage = null;
  }
  return goldenImage ?? configured;
}

async function deleteSandbox(sandbox: Sandbox): Promise<void> {
  await daytonaV2()
    .delete(sandbox, { timeoutSeconds: 120 })
    .catch(() => undefined);
}

/**
 * Every session gets its own VM, so any sandbox still carrying this owner's
 * browser label is left over from an earlier run (a crash, a restart) and is
 * destroyed before a new one is created. This is what keeps cookies, Google
 * logins and history from surviving into the next session.
 */
async function cleanupOwnerSandboxes(ownerKey: string): Promise<void> {
  try {
    const result = await daytonaV2().search({
      labels: {
        rocko: "browser",
        rocko_owner: daytonaOwnerLabel(ownerKey),
      },
      limit: 20,
    });
    await Promise.all(result.items.map((sandbox) => deleteSandbox(sandbox)));
  } catch {
    // Best effort: a fresh create below is still isolated from other users.
  }
}

async function resolveSandbox(record: BrowserRecord): Promise<{
  sandbox: Sandbox;
  os: BrowserOs;
}> {
  const config = browserConfig();
  const ownerKey = record.ownerKey;
  if (config.os === "linux") {
    const sandbox = await createLinuxBrowserSandbox(
      record,
      Date.now().toString(36),
    );
    return { sandbox, os: "linux" };
  }
  const region = macosCreateRegion();
  const label = regionLabel(region);
  const image = await preferredMacosImage(config.macosImage);
  log(record, `Welcome to ${label}${region ? ` (${region})` : ""}`);
  log(record, "Clearing any sandbox from an earlier session");
  await cleanupOwnerSandboxes(ownerKey);
  log(record, `Creating a fresh macOS sandbox from ${image}`);
  try {
    const sandbox = await daytonaMacosSandbox(ownerKey, {
      image,
      region,
      reservation: config.macosReservation,
      fresh: true,
    });
    return { sandbox, os: "macos" };
  } catch (error) {
    if (!config.linuxFallback || !isMacUnavailable(error)) {
      throw new Error(describeMacError(error));
    }
    log(
      record,
      `macOS unavailable (${error instanceof Error ? error.message.slice(0, 120) : "no Mac"}); falling back to Linux`,
    );
    const sandbox = await createLinuxBrowserSandbox(
      record,
      `${Date.now().toString(36)}-linux`,
    );
    return { sandbox, os: "linux" };
  }
}

async function ensureRunning(
  sandbox: Sandbox,
  onStep?: (message: string) => void,
): Promise<void> {
  const deadline = Date.now() + browserConfig().startTimeoutMs;
  let reported = "";
  for (;;) {
    try {
      await sandbox.refreshData();
    } catch {
      if (Date.now() > deadline) throw new Error("The sandbox is unreachable.");
      await sleep(3_000);
      continue;
    }
    const state = sandbox.state;
    if (state === "started") return;
    if (state === "error") {
      throw new Error(sandbox.error || "The browser sandbox failed to start.");
    }
    if (state === "destroyed" || state === "destroying") {
      throw new Error("The browser sandbox was removed before it started.");
    }
    if (state === "paused") {
      if (reported !== state) onStep?.("Resuming the paused sandbox");
      reported = state;
      await daytonaV2()
        .resume(sandbox, { timeoutSeconds: 180 })
        .catch(() => undefined);
      continue;
    }
    if (state === "stopped" || state === "unknown") {
      if (reported !== state) onStep?.("Starting the sandbox");
      reported = state;
      await daytonaV2()
        .start(sandbox, { timeoutSeconds: 180 })
        .catch(() => undefined);
      continue;
    }
    // `queued`, `creating`, `starting`, `pausing`, `stopping`: the platform is
    // already transitioning the VM, so calling start would conflict. Wait.
    if (reported !== state) {
      onStep?.(
        state === "queued" || state === "creating"
          ? "Provisioning the sandbox"
          : "Waiting for the sandbox",
      );
      reported = state;
    }
    if (Date.now() > deadline) {
      throw new Error(
        "The macOS sandbox did not finish provisioning in time. A Mac reservation may be out of capacity.",
      );
    }
    await sleep(3_000);
  }
}

async function desktopReady(
  sandbox: Sandbox,
  os: BrowserOs,
): Promise<boolean> {
  const status = await sandbox.computerUse.status().catch(() => null);
  if (status?.desktop === "ready") return true;
  if (os === "macos") {
    // The macOS desktop is part of the VM and has no separate start. Probe a
    // frame instead of waiting for a Linux-style desktop state.
    const shot = await sandbox.computerUse.screen
      .screenshot({ format: "jpeg", quality: 50 })
      .catch(() => null);
    return Boolean(shot?.screenshot);
  }
  return false;
}

async function ensureDesktop(
  sandbox: Sandbox,
  os: BrowserOs,
  onStep?: (message: string) => void,
): Promise<void> {
  const [width, height] = browserConfig().resolution;
  // `resolution` is Linux-only, so send it only there.
  const desired = os === "linux" ? { resolution: { width, height } } : undefined;
  if (await desktopReady(sandbox, os)) {
    if (!desired) return;
    // Persistent sandboxes can still run an older desktop size. Upscaling that
    // framebuffer to the panel is what made the browser look blurry, so restart
    // the desktop at the configured size once instead of streaming it as-is.
    const status = await sandbox.computerUse.status().catch(() => null);
    const current = status && "resolution" in status ? status.resolution : undefined;
    if (!current || (current.width === width && current.height === height)) return;
    onStep?.(`Resizing the desktop to ${width}×${height}`);
    await sandbox.computerUse.restart(desired).catch(() => undefined);
    return;
  }
  onStep?.("Starting the desktop");
  const status = await sandbox.computerUse.status().catch(() => null);
  if (status?.desktop === "failed") {
    await sandbox.computerUse.restart(desired).catch(() => undefined);
  } else if (status?.desktop !== "ready") {
    await sandbox.computerUse.start(desired).catch(() => undefined);
  }
  const deadline = Date.now() + (os === "macos" ? 120_000 : 90_000);
  while (Date.now() < deadline) {
    if (await desktopReady(sandbox, os)) return;
    await sleep(1_000);
  }
  throw new Error("The sandbox desktop did not start.");
}

/** Install a broad font set so pages render with the intended faces, not the
 * bare X bitmap fallback. Also brings in setxkbmap for the US keymap. */
async function ensureLinuxFonts(sandbox: Sandbox): Promise<void> {
  const packages = [
    "fontconfig",
    "locales",
    "fonts-liberation",
    "fonts-liberation2",
    "fonts-dejavu-core",
    "fonts-dejavu-extra",
    "fonts-noto-core",
    "fonts-noto-color-emoji",
    "fonts-noto-mono",
    "fonts-freefont-ttf",
    "fonts-crosextra-carlito",
    "fonts-crosextra-caladea",
    "fonts-lato",
    "fonts-roboto",
    "fonts-open-sans",
    "fonts-unifont",
    "x11-xkb-utils",
    "x11-xserver-utils",
  ];
  await run(
    sandbox,
    [
      'mkdir -p "$HOME/.rocko"',
      'if [ -f "$HOME/.rocko/fonts-v2" ]; then echo fresh; exit 0; fi',
      "apt-get update -qq",
      ...packages.map(
        (name) =>
          `DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends ${name} >/dev/null 2>&1 || true`,
      ),
      "locale-gen en_US.UTF-8 >/dev/null 2>&1 || true",
      "fc-cache -f >/dev/null 2>&1 || true",
      'touch "$HOME/.rocko/fonts-v2"',
      "fc-list 2>/dev/null | wc -l",
    ].join("\n"),
    600,
    LINUX_ENV,
  );
}

/** Install or upgrade Google Chrome to the current stable build. */
async function ensureChrome(
  sandbox: Sandbox,
  os: BrowserOs,
): Promise<"current" | "installed"> {
  if (os === "macos") {
    const marker = `${MAC_HOME}/.rocko/chrome-check`;
    const result = await run(
      sandbox,
      [
        'mkdir -p "$HOME/.rocko" "$HOME/Applications"',
        'if [ -f "$HOME/.rocko/chrome-check" ] && [ -n "$(find "$HOME/.rocko/chrome-check" -mmin -360 2>/dev/null)" ]; then echo fresh; exit 0; fi',
        'APP="/Applications/Google Chrome.app"',
        '[ -d "$APP" ] || APP="$HOME/Applications/Google Chrome.app"',
        'CUR=$(defaults read "$APP/Contents/Info" CFBundleShortVersionString 2>/dev/null || true)',
        `LATEST=$(curl -fsSL ${shellQuote(CHROME_VERSIONS_API)} 2>/dev/null | python3 -c 'import sys,json; print(json.load(sys.stdin)["versions"][0]["version"])' 2>/dev/null || true)`,
        'if [ -d "$APP" ] && [ -n "$CUR" ] && { [ -z "$LATEST" ] || [ "$CUR" = "$LATEST" ]; }; then echo up-to-date; touch "$HOME/.rocko/chrome-check"; exit 0; fi',
        "echo installing",
      ].join("\n"),
      120,
      MAC_ENV,
    );
    if (result.stdout.includes("fresh") || result.stdout.includes("up-to-date")) {
      return "current";
    }
    const install = await run(
      sandbox,
      [
        "set -e",
        `curl -fsSL --retry 3 --retry-delay 2 -o /tmp/rocko-chrome.dmg ${shellQuote(CHROME_DMG)}`,
        "MNT=/tmp/rocko-chrome-mnt",
        "rm -rf $MNT",
        "mkdir -p $MNT",
        "hdiutil attach -nobrowse -noverify -quiet -mountpoint $MNT /tmp/rocko-chrome.dmg",
        // The sandbox user owns ~/Applications, so no privilege escalation.
        'rm -rf "$HOME/Applications/Google Chrome.app"',
        'ditto "$MNT/Google Chrome.app" "$HOME/Applications/Google Chrome.app"',
        "hdiutil detach $MNT -quiet || true",
        "rm -f /tmp/rocko-chrome.dmg",
        `touch ${shellQuote(marker)}`,
        'xattr -dr com.apple.quarantine "$HOME/Applications/Google Chrome.app" 2>/dev/null || true',
        '"$HOME/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --version || true',
      ].join("\n"),
      900,
      MAC_ENV,
    );
    const version = await run(
      sandbox,
      [
        'APP="/Applications/Google Chrome.app"',
        '[ -d "$APP" ] || APP="$HOME/Applications/Google Chrome.app"',
        'defaults read "$APP/Contents/Info" CFBundleShortVersionString 2>/dev/null || true',
      ].join("\n"),
      30,
      MAC_ENV,
    );
    if (!version.stdout.trim()) {
      throw new Error(
        install.stderr.trim().slice(0, 400) ||
          "Google Chrome could not be installed in the macOS sandbox.",
      );
    }
    return "installed";
  }

  const probe = await run(
    sandbox,
    [
      "command -v google-chrome || true",
      'CUR=$(google-chrome --version 2>/dev/null | grep -oE "[0-9]+\\.[0-9]+\\.[0-9]+\\.[0-9]+" | head -1)',
      'mkdir -p "$HOME/.rocko"',
      'if [ -f "$HOME/.rocko/chrome-check" ] && [ -n "$(find "$HOME/.rocko/chrome-check" -mmin -360 2>/dev/null)" ]; then echo fresh; exit 0; fi',
      `LATEST=$(curl -fsSL https://dl.google.com/linux/chrome/deb/dists/stable/main/binary-amd64/Packages 2>/dev/null | awk '/^Package: google-chrome-stable$/{f=1} f&&/^Version:/{print $2; exit}' | sed "s/-.*//")`,
      'if [ -n "$CUR" ] && { [ -z "$LATEST" ] || [ "$CUR" = "$LATEST" ]; }; then touch "$HOME/.rocko/chrome-check"; echo up-to-date; exit 0; fi',
      "echo installing",
    ].join("\n"),
    120,
    LINUX_ENV,
  );
  if (probe.stdout.includes("fresh") || probe.stdout.includes("up-to-date")) {
    return "current";
  }
  const install = await run(
    sandbox,
    [
      "set -e",
      "apt-get update -qq",
      `wget -q -O /tmp/rocko-chrome.deb ${CHROME_DEB}`,
      "DEBIAN_FRONTEND=noninteractive apt-get install -y /tmp/rocko-chrome.deb xdotool x11-utils x11-xkb-utils x11-xserver-utils fonts-liberation locales ca-certificates >/dev/null",
      "rm -f /tmp/rocko-chrome.deb",
      'mkdir -p "$HOME/.rocko" && touch "$HOME/.rocko/chrome-check"',
      "google-chrome --version",
    ].join("\n"),
    900,
    LINUX_ENV,
  );
  // The sandbox runner reports exit 0 for some failed lines, so verify the
  // binary exists before claiming the install worked.
  const installed = await run(
    sandbox,
    "command -v google-chrome >/dev/null 2>&1 && google-chrome --version || true",
    30,
    LINUX_ENV,
  );
  if (!installed.stdout.includes("Google Chrome")) {
    throw new Error(
      (install.stderr || install.stdout).trim().slice(0, 400) ||
        "Google Chrome could not be installed in the sandbox.",
    );
  }
  return "installed";
}

/** Quiet the macOS session: no dock, menu bar, banners, updates or Spotlight. */
async function settleMacos(sandbox: Sandbox): Promise<void> {
  await run(
    sandbox,
    [
      'mkdir -p "$HOME/.rocko"',
      'if [ -f "$HOME/.rocko/quiet-v1" ]; then echo quiet; exit 0; fi',
      "defaults write com.apple.dock autohide -bool true >/dev/null 2>&1 || true",
      "defaults write com.apple.dock show-recents -bool false >/dev/null 2>&1 || true",
      "defaults write com.apple.finder CreateDesktop -bool false >/dev/null 2>&1 || true",
      "defaults write NSGlobalDomain _HIHideMenuBar -bool true >/dev/null 2>&1 || true",
      "defaults -currentHost write com.apple.notificationcenterui doNotDisturb -bool true >/dev/null 2>&1 || true",
      "defaults write com.apple.SoftwareUpdate AutomaticCheckEnabled -bool false >/dev/null 2>&1 || true",
      "defaults write com.apple.SoftwareUpdate AutomaticDownload -bool false >/dev/null 2>&1 || true",
      "defaults write com.apple.SoftwareUpdate CriticalUpdateInstall -bool false >/dev/null 2>&1 || true",
      "defaults write com.apple.SetupAssistant DidSeeCloudSetup -bool true >/dev/null 2>&1 || true",
      "defaults write com.apple.SetupAssistant DidSeePrivacy -bool true >/dev/null 2>&1 || true",
      "defaults write com.apple.SetupAssistant DidSeeSiriSetup -bool true >/dev/null 2>&1 || true",
      "defaults write com.apple.SetupAssistant DidSeeAccessibility -bool true >/dev/null 2>&1 || true",
      "defaults write com.apple.SetupAssistant DidSeeAppearanceSetup -bool true >/dev/null 2>&1 || true",
      "defaults write com.apple.assistant.support 'Assistant Enabled' -bool false >/dev/null 2>&1 || true",
      // Night Shift warms the whole screen orange; disable it (and colour
      // filters) so the stream shows true colours.
      "defaults -currentHost write com.apple.CoreBrightness CBBlueReductionStatus -dict CBBlueReductionEnabled -bool false CBBlueLightReductionEnabled -bool false >/dev/null 2>&1 || true",
      "sudo defaults write /Library/Preferences/com.apple.CoreBrightness.plist CBBlueReductionStatus -dict CBBlueReductionEnabled -bool false CBBlueLightReductionEnabled -bool false >/dev/null 2>&1 || true",
      "defaults write com.apple.mediaaccessibility ColorFilterEnabled -bool false >/dev/null 2>&1 || true",
      "killall corebrightnessd >/dev/null 2>&1 || true",
      // No display sleep (a sleeping screen freezes the stream) and no Spotlight
      // indexing, which is the largest idle CPU consumer on a fresh VM.
      "sudo pmset -a displaysleep 0 sleep 0 >/dev/null 2>&1 || true",
      "sudo mdutil -a -i off >/dev/null 2>&1 || true",
      "sudo softwareupdate --schedule off >/dev/null 2>&1 || true",
      "killall NotificationCenter >/dev/null 2>&1 || true",
      "killall UserNotificationCenter >/dev/null 2>&1 || true",
      "killall Siri >/dev/null 2>&1 || true",
      "killall Finder >/dev/null 2>&1 || true",
      "killall Dock >/dev/null 2>&1 || true",
      "killall SystemUIServer >/dev/null 2>&1 || true",
      'touch "$HOME/.rocko/quiet-v1"',
      "true",
    ].join("\n"),
    120,
    MAC_ENV,
  );
}

/** Provision a macOS VM to be the Rocko Browser golden image. */
export async function provisionMacosBrowser(sandbox: Sandbox): Promise<void> {
  await settleMacos(sandbox);
  await ensureChrome(sandbox, "macos");
}

async function chromeRunning(
  sandbox: Sandbox,
  os: BrowserOs,
): Promise<boolean> {
  const result = await run(
    sandbox,
    os === "macos"
      ? "pgrep -f 'Google Chrome' >/dev/null 2>&1 && echo up || true"
      : "pgrep -f 'google-chrome' >/dev/null 2>&1 && echo up || true",
    20,
    os === "macos" ? MAC_ENV : LINUX_ENV,
  );
  return result.stdout.includes("up");
}

/** Full-screen, pixel-exact Chrome: 1:1 at the desktop resolution, no scaling blur. */
async function launchChrome(sandbox: Sandbox, os: BrowserOs): Promise<void> {
  const config = browserConfig();
  const [width, height] = config.resolution;
  if (os === "macos") {
    await run(
      sandbox,
      [
        "defaults write com.apple.dock autohide -bool true >/dev/null 2>&1 || true",
        "defaults write com.apple.dock show-recents -bool false >/dev/null 2>&1 || true",
        "defaults write NSGlobalDomain _HIHideMenuBar -bool true >/dev/null 2>&1 || true",
        "killall Dock >/dev/null 2>&1 || true",
        "killall SystemUIServer >/dev/null 2>&1 || true",
        "pkill -f 'Google Chrome' >/dev/null 2>&1 || true",
        "true",
      ].join("\n"),
      30,
      MAC_ENV,
    );
    const chromeArgs = [
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-sync",
      "--disable-infobars",
      "--disable-features=CalculateNativeWinOcclusion,WebContentsForceDark,PrivacySandboxSettings4,SearchEngineChoice",
      "--force-color-profile=srgb",
      "--force-device-scale-factor=1",
      "--lang=en-GB",
      "--accept-lang=en-GB,en-US,en",
      // Fullscreen hides the desktop wallpaper, dock and menu bar, so the
      // stream is all browser and no pixel is spent on macOS chrome.
      "--start-fullscreen",
      `--window-size=${width},${height}`,
      "--window-position=0,0",
      // No permission bubbles, keychain prompts or crash-restore notices.
      "--deny-permission-prompts",
      "--use-mock-keychain",
      "--password-store=basic",
      "--hide-crash-restore-bubble",
      "--disable-component-update",
      "--disable-background-networking",
      "--disable-default-apps",
      "--no-service-autorun",
      "--disable-extensions",
      "--disable-backgrounding-occluded-windows",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "--disable-search-engine-choice-screen",
      `--user-data-dir="$HOME/Library/Application Support/RockoChrome"`,
      shellQuote(config.homeUrl),
    ].join(" ");
    await run(
      sandbox,
      [
        'APP="/Applications/Google Chrome.app"',
        '[ -d "$APP" ] || APP="$HOME/Applications/Google Chrome.app"',
        // Launch in the console user's GUI session. Commands already run as
        // `lume`, but if a deployment runs them as root, `launchctl asuser`
        // still targets the logged-in desktop.
        `if [ "$(id -u)" = "0" ] && id -u lume >/dev/null 2>&1; then launchctl asuser "$(id -u lume)" sudo -u lume open -n "$APP" --args ${chromeArgs}; else open -n "$APP" --args ${chromeArgs}; fi`,
      ].join("\n"),
      60,
      MAC_ENV,
    );
    let opened = false;
    for (let i = 0; i < 10; i += 1) {
      if (await chromeRunning(sandbox, os)) {
        opened = true;
        break;
      }
      await sleep(1_000);
    }
    if (!opened) {
      // LaunchServices can refuse a shell-launched app; start the bundle
      // binary as a durable process instead.
      await sandbox.process.start(
        `APP="/Applications/Google Chrome.app"; [ -d "$APP" ] || APP="$HOME/Applications/Google Chrome.app"; exec "$APP/Contents/MacOS/Google Chrome" ${chromeArgs} >> /tmp/rocko-chrome.log 2>&1`,
        { env: MAC_ENV, cwd: MAC_HOME },
      );
    }
    return;
  }

  await sandbox.process.start(
    `exec google-chrome --no-sandbox --test-type --disable-dev-shm-usage --disable-gpu --start-maximized --window-position=0,0 --window-size=${width},${height} --lang=en-GB --accept-lang=en-GB,en-US,en --force-color-profile=srgb --force-device-scale-factor=1 --no-first-run --no-default-browser-check --disable-infobars --disable-backgrounding-occluded-windows --disable-background-timer-throttling --disable-renderer-backgrounding --disable-sync --user-data-dir=${LINUX_HOME}/.config/rocko-chrome ${shellQuote(config.homeUrl)} >> /tmp/rocko-browser-chrome.log 2>&1`,
    { env: LINUX_ENV, cwd: LINUX_HOME },
  );
  // Chrome maps its window a moment after the process starts. Poll for it so
  // the fit below always lands: a window that appears after the first xdotool
  // pass would otherwise keep its default geometry and clip the tab strip.
  await run(
    sandbox,
    [
      "for attempt in $(seq 1 30); do",
      "  ids=$(xdotool search --onlyvisible --class 'google-chrome|Google-chrome|chromium|Chromium' 2>/dev/null | head -3)",
      '  [ -n "$ids" ] && break',
      "  sleep 0.5",
      "done",
      'for id in $ids; do',
      "  xdotool windowstate --remove fullscreen \"$id\" >/dev/null 2>&1 || true",
      `  xdotool windowsize "$id" ${width} ${height} >/dev/null 2>&1 || true`,
      '  xdotool windowmove "$id" 0 0 >/dev/null 2>&1 || true',
      '  xdotool windowstate --add maximized "$id" >/dev/null 2>&1 || true',
      "done",
      "true",
    ].join("\n"),
    30,
    LINUX_ENV,
  );
}

async function waitForChrome(
  sandbox: Sandbox,
  os: BrowserOs,
  timeoutMs = 45_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await chromeRunning(sandbox, os)) return;
    await sleep(500);
  }
  const logs = await run(
    sandbox,
    os === "macos"
      ? "pgrep -af 'Google Chrome' | head -3; ls -d '/Applications/Google Chrome.app' \"$HOME/Applications/Google Chrome.app\" 2>/dev/null"
      : "tail -n 30 /tmp/rocko-browser-chrome.log 2>/dev/null; pgrep -af chrome | head -5",
    20,
    os === "macos" ? MAC_ENV : LINUX_ENV,
  );
  throw new Error(
    `Chrome did not start in the sandbox. ${logs.stdout.trim().slice(0, 400)}`,
  );
}

async function directStreamUrl(sandbox: Sandbox): Promise<string | null> {
  const token = await sandbox
    .createAccessToken({ operations: ["desktop"], ttlSeconds: 2 * 60 * 60 })
    .catch(() => null);
  if (!token) return null;
  try {
    const base = daytonaVncUrl(sandbox);
    const separator = base.includes("?") ? "&" : "?";
    return `${base}${separator}daytona_token=${encodeURIComponent(token.accessToken)}`;
  } catch {
    return null;
  }
}

async function resolveResolution(
  sandbox: Sandbox,
  os: BrowserOs,
): Promise<[number, number]> {
  const [fallbackWidth, fallbackHeight] = browserConfig().resolution;
  try {
    const info = await sandbox.computerUse.display.info();
    const display = info.displays.find((entry) => entry.isActive) ?? info.displays[0];
    if (display?.width && display.height) {
      return [display.width, display.height];
    }
  } catch {
    // Display info is unavailable on some macOS VMs; use the configured size.
  }
  return os === "macos" ? [1280, 800] : [fallbackWidth, fallbackHeight];
}

async function boot(record: BrowserRecord): Promise<void> {
  const alive = () => records.get(record.ownerKey) === record;
  const { sandbox, os } = await resolveSandbox(record);
  if (!alive()) {
    await deleteSandbox(sandbox);
    return;
  }
  record.sandbox = sandbox;
  record.os = os;
  log(
    record,
    `${os === "macos" ? "macOS" : "Linux"} sandbox ${sandbox.id} reserved`,
  );
  await ensureRunning(sandbox, (message) => log(record, message));
  if (!alive()) {
    await deleteSandbox(sandbox);
    return;
  }
  if (os === "macos") {
    log(record, "Quieting the macOS session");
    await settleMacos(sandbox);
  }
  if (os === "linux") {
    await ensureDesktop(sandbox, os, (message) => log(record, message));
    if (!alive()) {
      await deleteSandbox(sandbox);
      return;
    }
    log(record, "Installing desktop fonts");
    await ensureLinuxFonts(sandbox);
    // A bare Xvfb can start without a keymap, which makes the server apply
    // Shift as a lock or drop it entirely (everything types lowercase). Bind
    // the US layout explicitly, then clear any latched Caps Lock and hide the
    // desktop chrome behind Chrome.
    await run(
      sandbox,
      [
        "command -v setxkbmap >/dev/null 2>&1 && setxkbmap -layout us >/dev/null 2>&1 || true",
        "if command -v xset >/dev/null 2>&1 && xset q 2>/dev/null | grep -Eq 'Caps Lock:[[:space:]]+on'; then command -v xdotool >/dev/null 2>&1 && xdotool key --clearmodifiers Caps_Lock || true; fi",
        "command -v xsetroot >/dev/null 2>&1 && xsetroot -solid '#000000' 2>/dev/null || true",
        "pkill -f xfce4-panel >/dev/null 2>&1 || true",
        "pkill -f xfdesktop >/dev/null 2>&1 || true",
        "pkill -f xfce4-notifyd >/dev/null 2>&1 || true",
        "pkill -f plank >/dev/null 2>&1 || true",
        "pkill -f docky >/dev/null 2>&1 || true",
        "pkill -f tint2 >/dev/null 2>&1 || true",
      ].join("\n"),
      25,
      LINUX_ENV,
    );
  } else {
    // The macOS console desktop ships with the VM. The computer-use agent only
    // powers screenshot fallback, so warm it in parallel with the Chrome
    // install instead of holding up the first paint.
    void ensureDesktop(sandbox, os).catch(() => undefined);
  }
  log(record, "Checking Google Chrome (stable)");
  const chrome = await ensureChrome(sandbox, os);
  log(
    record,
    chrome === "installed"
      ? "Installed the latest stable Chrome"
      : "Chrome is already up to date",
  );
  const running = await chromeRunning(sandbox, os);
  if (!running) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      log(record, attempt === 0 ? "Launching Chrome" : "Retrying Chrome launch");
      await launchChrome(sandbox, os);
      try {
        await waitForChrome(sandbox, os, 25_000);
        break;
      } catch (error) {
        if (attempt === 2) throw error;
        await sleep(2_000);
      }
    }
  } else {
    log(record, "Chrome is already open");
  }
  log(record, "Opening the live stream");
  record.direct = await directStreamUrl(sandbox);
  record.resolution = await resolveResolution(sandbox, os);
  record.status = "live";
  log(record, "Connected");
  touch(record);
}

export function browserConfigured(): boolean {
  return isBrowserConfigured();
}

export function browserView(ownerKey: string): BrowserSessionView | null {
  const record = records.get(ownerKey);
  return record ? view(record) : null;
}

export function browserStreamTarget(
  ownerKey: string,
  sessionId: string,
): BrowserStreamTarget | null {
  const record = records.get(ownerKey);
  if (!record || record.sessionId !== sessionId) return null;
  if (record.status !== "live" || !record.sandbox) return null;
  touch(record);
  return {
    wsUrl: daytonaVncUrl(record.sandbox),
    headers: { Authorization: `Bearer ${daytonaApiKey()}` },
  };
}

export async function browserFrame(
  ownerKey: string,
): Promise<Uint8Array | null> {
  const record = records.get(ownerKey);
  if (!record || record.status !== "live" || !record.sandbox) return null;
  touch(record);
  const shot = await record.sandbox.computerUse.screen
    .screenshot({ format: "png" })
    .catch(() => null);
  if (!shot?.screenshot) return null;
  return new Uint8Array(Buffer.from(shot.screenshot, "base64"));
}

export async function startBrowser(
  ownerKey: string,
): Promise<BrowserSessionView> {
  if (!isBrowserConfigured()) {
    throw new Error(
      "The browser is not configured. Set DAYTONA_API_KEY to host Chrome in a sandbox.",
    );
  }
  const existing = records.get(ownerKey);
  if (existing) {
    if (existing.starting || existing.status === "starting") return view(existing);
    if (existing.status === "live") {
      touch(existing);
      return view(existing);
    }
    // A failed or stopped session is discarded, VM included, before retrying.
    records.delete(ownerKey);
    clearIdle(existing);
    if (existing.sandbox) void deleteSandbox(existing.sandbox);
  }

  const record: BrowserRecord = {
    ownerKey,
    sessionId: browserSessionId(ownerKey),
    os: browserConfig().os,
    sandbox: null,
    status: "starting",
    resolution: browserConfig().resolution,
    direct: null,
    startedAt: Date.now(),
    lastUsedAt: Date.now(),
    logs: [],
    starting: null,
    idleTimer: null,
  };
  records.set(ownerKey, record);
  log(record, "Starting Rocko Browser");
  // Return immediately; the page polls and renders these steps as they land.
  record.starting = boot(record)
    .catch(async (error: unknown) => {
      record.status = "error";
      record.error =
        error instanceof Error
          ? error.message.slice(0, 300)
          : "The browser could not start.";
      log(record, record.error);
      // A failed start must not leave a running VM (and its Mac slot) behind.
      if (record.sandbox) await deleteSandbox(record.sandbox);
    })
    .finally(() => {
      record.starting = null;
    });
  return view(record);
}

export async function stopBrowser(ownerKey: string): Promise<boolean> {
  const record = records.get(ownerKey);
  if (!record) return false;
  records.delete(ownerKey);
  clearIdle(record);
  if (!record.sandbox) return true;
  // Delete, never pause: the VM, its Chrome profile and every cookie go with
  // it, so a Google login from this session cannot survive into the next one.
  await deleteSandbox(record.sandbox);
  return true;
}

export async function shutdownBrowsers(): Promise<void> {
  const all = [...records.values()];
  records.clear();
  await Promise.all(
    all.map(async (record) => {
      clearIdle(record);
      if (!record.sandbox) return;
      await deleteSandbox(record.sandbox);
    }),
  );
}
