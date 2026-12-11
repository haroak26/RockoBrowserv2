import { type Express } from "express";
import {
  createServer as createViteServer,
  createLogger,
  type InlineConfig,
} from "vite";
import { type Server } from "http";
import viteConfig from "../vite.config";
import fs from "fs";
import path from "path";
import { nanoid } from "nanoid";
import { injectMeta } from "./html-inject";

const viteLogger = createLogger();

export async function setupVite(server: Server, app: Express) {
  const serverOptions: InlineConfig["server"] = {
    middlewareMode: true,
    hmr: { server, path: "/vite-hmr" },
    allowedHosts: true as const,
    // Vite serves optimized deps with `max-age=31536000,immutable`. When it
    // discovers a new dependency at runtime it re-optimizes and can emit new
    // chunk file names while reusing the same browser hash, so a browser that
    // cached the previous dep graph keeps requesting deleted chunks and Vite
    // throws ERR_FILE_NOT_FOUND_IN_OPTIMIZED_DEP_DIR. Revalidate instead
    // (304s when unchanged) so a re-optimization self-heals on reload.
    headers: { "Cache-Control": "no-cache" },
  };

  // Vite normally invokes the config function with `{ command, mode, ... }`.
  // Pass the same shape so configs that branch on `command` work in dev.
  const resolvedConfig: InlineConfig = typeof viteConfig === "function"
    ? await (viteConfig as (env: { command: "serve" | "build"; mode: string }) => Promise<InlineConfig>)({
        command: "serve",
        mode: process.env.NODE_ENV === "production" ? "production" : "development",
      })
    : await viteConfig;

  const vite = await createViteServer({
    ...resolvedConfig,
    configFile: false,
    customLogger: {
      ...viteLogger,
      error: (msg, options) => {
        viteLogger.error(msg, options);
      },
    },
    server: serverOptions,
    appType: "custom",
  });

  app.use(vite.middlewares);

  app.use("/{*path}", async (req, res, next) => {
    const url = req.originalUrl;

    try {
      const clientTemplate = path.resolve(
        import.meta.dirname,
        "..",
        "client",
        "index.html",
      );

      // always reload the index.html file from disk incase it changes
      let template = await fs.promises.readFile(clientTemplate, "utf-8");
      template = template.replace(
        `src="/src/main.tsx"`,
        `src="/src/main.tsx?v=${nanoid()}"`,
      );
      let page = await vite.transformIndexHtml(url, template);
      const origin = `${req.protocol}://${req.get("host") ?? "localhost"}`;
      page = injectMeta(page, `${origin}${url}`);
      res.status(200).set({ "Content-Type": "text/html", "Cache-Control": "no-store, max-age=0" }).end(page);
    } catch (e) {
      vite.ssrFixStacktrace(e as Error);
      next(e);
    }
  });
}
