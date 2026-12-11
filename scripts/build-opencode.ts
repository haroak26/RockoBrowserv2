import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const CLONE = path.join(ROOT, "rocko-code", "opencode");
const VERSION = "1.19.6";
const TAG = `v${VERSION}`;
const OUT_DIR = path.join(ROOT, "rocko-code", "bin");
const OUT = path.join(OUT_DIR, "opencode");

function commandExists(command: string): boolean {
  const result = spawnSync("bash", ["-lc", `command -v ${command}`], {
    stdio: "ignore",
  });
  return result.status === 0;
}

function run(
  command: string,
  args: string[],
  cwd: string,
  env?: NodeJS.ProcessEnv,
): void {
  console.log(`$ ${command} ${args.join(" ")}`);
  execFileSync(command, args, {
    cwd,
    stdio: "inherit",
    env: env ? { ...process.env, ...env } : process.env,
  });
}

function cloneOpenCode(): void {
  mkdirSync(path.dirname(CLONE), { recursive: true });
  const packageFile = path.join(CLONE, "packages", "opencode", "package.json");
  if (existsSync(packageFile)) {
    const pkg = JSON.parse(readFileSync(packageFile, "utf8")) as { version?: string };
    if (pkg.version === VERSION) return;
    throw new Error(
      `rocko-code/opencode is ${pkg.version ?? "unknown"}; expected ${VERSION}. Remove it and retry.`,
    );
  }
  run(
    "git",
    [
      "clone",
      "--depth",
      "1",
      "--branch",
      TAG,
      "https://github.com/anomalyco/opencode.git",
      CLONE,
    ],
    ROOT,
  );
}

function bunVersion(binary: string): string {
  return spawnSync(binary, ["--version"], { encoding: "utf8" }).stdout?.trim() ?? "";
}

function installBun(): string {
  const installDir = path.join(ROOT, ".cache", "bun144");
  mkdirSync(installDir, { recursive: true });
  const binary = path.join(installDir, "bin", "bun");
  if (existsSync(binary) && bunVersion(binary).startsWith("1.4.4")) return binary;
  console.log("[rocko-code] installing Bun 1.4.4");
  execFileSync(
    "bash",
    [
      "-lc",
      `curl -fsSL https://bun.sh/install | BUN_INSTALL=${JSON.stringify(installDir)} bash -s "bun-v1.4.4"`,
    ],
    { stdio: "inherit" },
  );
  if (!existsSync(binary)) throw new Error("Bun 1.4.4 installation failed.");
  return binary;
}

function resolveBun(): string {
  const candidates = [
    process.env.BUN_BIN,
    commandExists("bun") ? "bun" : null,
    path.join(ROOT, ".cache", "bun144", "bin", "bun"),
  ].filter((value): value is string => Boolean(value));
  for (const candidate of candidates) {
    if (candidate !== "bun" && !existsSync(candidate)) continue;
    if (bunVersion(candidate).startsWith("1.4.4")) return candidate;
  }
  return installBun();
}

function findBinary(): string {
  const dist = path.join(CLONE, "packages", "opencode", "dist");
  if (!existsSync(dist)) throw new Error("opencode produced no dist directory.");
  const stack = [dist];
  while (stack.length > 0) {
    const current = stack.pop()!;
    for (const entry of readdirSync(current)) {
      const full = path.join(current, entry);
      const stat = statSync(full);
      if (stat.isDirectory()) {
        stack.push(full);
        continue;
      }
      if (entry === "opencode") return full;
    }
  }
  throw new Error("Could not find the built opencode binary.");
}

cloneOpenCode();
const bun = resolveBun();
console.log(`[rocko-code] building opencode ${VERSION} with Bun ${bunVersion(bun) || "unknown"}`);

run(bun, ["install", "--frozen-lockfile"], CLONE);
const buildArgs = [
  "run",
  "script/build.ts",
  "--single",
  "--skip-install",
  "--skip-embed-web-ui",
];
if (process.env.ROCKO_CODE_OPENCODE_BASELINE === "1") buildArgs.push("--baseline");
run(
  bun,
  buildArgs,
  path.join(CLONE, "packages", "opencode"),
  { OPENCODE_VERSION: VERSION, OPENCODE_CHANNEL: "latest" },
);

mkdirSync(OUT_DIR, { recursive: true });
const binary = findBinary();
copyFileSync(binary, OUT);
execFileSync("chmod", ["755", OUT]);
const builtVersion = execFileSync(OUT, ["--version"], { encoding: "utf8" }).trim();
if (builtVersion !== VERSION) {
  throw new Error(`Built opencode reports ${builtVersion}; expected ${VERSION}.`);
}
console.log(`[rocko-code] wrote ${OUT} (${builtVersion})`);
