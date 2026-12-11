import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";

// esbuild ships its binary as a platform-specific optional dependency. Some
// installs (notably npm on Render/Node 22) drop it, so this postinstall puts it
// back. It must NOT spawn `npm` here: a nested npm process during an npm
// lifecycle is what triggers npm's "Exit handler never called!" crash, so the
// tarball is fetched straight from the registry instead.

const root = process.cwd();
const hiddenLock = join(root, "node_modules/.package-lock.json");
const lockPath = existsSync(hiddenLock)
  ? hiddenLock
  : join(root, "package-lock.json");

if (!existsSync(lockPath)) process.exit(0);

const lock = JSON.parse(readFileSync(lockPath, "utf8"));
const esbuildDirs = new Set(
  Object.keys(lock.packages ?? {})
    .filter((key) => key.endsWith("node_modules/esbuild"))
    .map((key) => join(root, key)),
);
esbuildDirs.add(join(root, "node_modules/esbuild"));

function packageVersion(dir) {
  try {
    return JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).version;
  } catch {
    return null;
  }
}

function resolvePlatformPackage(esbuildDir, platformPackage) {
  try {
    const require = createRequire(join(esbuildDir, "lib", "main.js"));
    const binary = require.resolve(`${platformPackage}/bin/esbuild`);
    return packageVersion(dirname(dirname(binary)));
  } catch {
    return null;
  }
}

function tarballUrl(platformPackage, version) {
  const slash = platformPackage.indexOf("/");
  const name = platformPackage.slice(slash + 1);
  return `https://registry.npmjs.org/${platformPackage}/-/${name}-${version}.tgz`;
}

async function download(url, destination) {
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok) {
    throw new Error(`registry returned ${response.status} for ${url}`);
  }
  writeFileSync(destination, Buffer.from(await response.arrayBuffer()));
}

async function installPlatformPackage(esbuildDir, platformPackage, version) {
  const target = join(dirname(esbuildDir), platformPackage);
  const staging = mkdtempSync(join(tmpdir(), "esbuild-platform-"));
  try {
    const tarball = join(staging, "package.tgz");
    await download(tarballUrl(platformPackage, version), tarball);

    rmSync(target, { recursive: true, force: true });
    mkdirSync(target, { recursive: true });
    execFileSync("tar", [
      "-xzf",
      tarball,
      "-C",
      target,
      "--strip-components=1",
    ]);

    const binary = join(target, "bin", process.platform === "win32" ? "esbuild.exe" : "esbuild");
    if (!existsSync(binary)) throw new Error(`missing ${binary}`);
    if (process.platform !== "win32") chmodSync(binary, 0o755);

    console.log(
      `[ensure-esbuild] restored ${platformPackage}@${version} for ${esbuildDir.slice(root.length + 1)}`,
    );
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

for (const esbuildDir of esbuildDirs) {
  const version = packageVersion(esbuildDir);
  if (!version) continue;

  let optionalDependencies = {};
  try {
    optionalDependencies =
      JSON.parse(readFileSync(join(esbuildDir, "package.json"), "utf8"))
        .optionalDependencies ?? {};
  } catch {
    continue;
  }

  const platformPackage = Object.keys(optionalDependencies).find(
    (name) => name === `@esbuild/${process.platform}-${process.arch}`,
  );
  if (!platformPackage) continue;

  if (resolvePlatformPackage(esbuildDir, platformPackage) === version) continue;

  try {
    await installPlatformPackage(
      esbuildDir,
      platformPackage,
      optionalDependencies[platformPackage],
    );
  } catch (error) {
    console.warn(
      `[ensure-esbuild] could not install ${platformPackage}@${optionalDependencies[platformPackage]}: ${error.message}`,
    );
  }
}
