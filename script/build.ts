import { build as esbuild } from "esbuild";
import { build as viteBuild } from "vite";
import { copyFile, mkdir, rm, readFile } from "fs/promises";

// server deps to bundle to reduce openat(2) syscalls
// which helps cold start times
const allowlist = [
  "@google/generative-ai",
  "@neondatabase/serverless",
  "@visulima/email-verifier",
  "enrich-email",
  "axios",
  "connect-pg-simple",
  "cors",
  "date-fns",
  "drizzle-orm",
  "drizzle-zod",
  "express",
  "express-rate-limit",
  "express-session",
  "jsonwebtoken",
  "marked",
  "multer",
  "nanoid",
  "nodemailer",
  "openai",
  // ESM-only: bundling it avoids the CJS default-import interop break
  // (esbuild wraps require("p-limit") so `.default` is not callable).
  "p-limit",
  "stripe",
  "uuid",
  "ws",
  "xlsx",
  "zod",
  "zod-validation-error",
];

// "all" builds client + server (Replit, local). "client" is used by Cloudflare
// Pages, "server" by Render/Railway where the static bundle is not needed.
const target = (process.env.BUILD_TARGET ?? "all").toLowerCase();
const buildClient = target === "all" || target === "client";
const buildServer = target === "all" || target === "server";

async function buildAll() {
  if (!buildClient && !buildServer) {
    throw new Error(`Unknown BUILD_TARGET "${target}" (expected "all", "client" or "server")`);
  }

  if (target === "all") {
    await rm("dist", { recursive: true, force: true });
  } else {
    await rm(`dist/${buildClient ? "public" : "server"}`, { recursive: true, force: true });
  }

  if (buildClient) {
    console.log("building client...");
    await viteBuild();
    console.log("building widget embed...");
    await viteBuild({ configFile: "vite.widget.config.ts" });
  }

  if (!buildServer) return;

  console.log("building server...");
  const pkg = JSON.parse(await readFile("package.json", "utf-8"));
  const allDeps = [
    ...Object.keys(pkg.dependencies || {}),
    ...Object.keys(pkg.devDependencies || {}),
  ];
  const externals = allDeps.filter((dep) => !allowlist.includes(dep));

  await esbuild({
    entryPoints: ["server/index.ts"],
    platform: "node",
    bundle: true,
    format: "cjs",
    outfile: "dist/server/index.cjs",
    define: {
      "process.env.NODE_ENV": '"production"',
    },
    minify: true,
    external: externals,
    logLevel: "info",
  });

  // connect-pg-simple reads ./table.sql relative to __dirname at runtime to
  // create the session table when missing. Bundling it moves __dirname to
  // dist/server, so ship the SQL next to the bundle instead of letting the
  // store cache an ENOENT and fail every session until the process restarts.
  await mkdir("dist/server", { recursive: true });
  await copyFile("node_modules/connect-pg-simple/table.sql", "dist/server/table.sql");
}

buildAll().catch((err) => {
  console.error(err);
  process.exit(1);
});
