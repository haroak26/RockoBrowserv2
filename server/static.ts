import express, { type Express } from "express";
import fs from "fs";
import path from "path";
import { injectMeta } from "./html-inject";

// The production server is bundled to CJS (`dist/server/index.cjs`), where
// `import.meta` is unavailable. This module is only reached in dev as ESM.
const here =
  typeof __dirname !== "undefined"
    ? __dirname
    : path.resolve(process.cwd(), "dist", "server");

function resolveDistPublic(): string {
  const fromDirname = path.resolve(here, "../public");
  if (fs.existsSync(fromDirname + "/index.html")) return fromDirname;
  const fromCwd = path.resolve(process.cwd(), "dist/public");
  if (fs.existsSync(fromCwd + "/index.html")) return fromCwd;
  return path.resolve(here, "public");
}

export function serveStatic(app: Express) {
  const distPath = resolveDistPublic();
  if (!fs.existsSync(distPath)) {
    throw new Error(
      `Could not find the build directory: ${distPath}, make sure to build the client first`,
    );
  }

  app.use(
    express.static(distPath, {
      setHeaders: (res, filePath) => {
        // Hashed Vite assets never change; the HTML shell must revalidate so
        // a deploy is picked up on the next navigation.
        if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        } else if (filePath.endsWith("index.html")) {
          res.setHeader("Cache-Control", "public, max-age=0, must-revalidate");
        }
      },
    }),
  );

  // fall through to index.html if the file doesn't exist
  app.use("/{*path}", (req, res) => {
    // API routes are JSON-only: an unknown one must 404 instead of falling
    // through to the SPA shell, which would look like a 200 with an HTML body.
    if (req.path.startsWith("/api/")) {
      res.status(404).json({ message: "Not found" });
      return;
    }
    const html = fs.readFileSync(path.resolve(distPath, "index.html"), "utf-8");
    const origin = `${req.protocol}://${req.get("host") ?? "localhost"}`;
    const injected = injectMeta(html, `${origin}${req.originalUrl}`);
    res.status(200).set({ "Content-Type": "text/html" }).end(injected);
  });
}
