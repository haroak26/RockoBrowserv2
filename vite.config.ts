import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";
import { injectMeta } from "./shared/seo-html";
import {
  AGENT_PAGES,
  agentManifest,
  agentMarkdownFor,
  fullAgentMarkdown,
  markdownUrlFor,
} from "./shared/agent-content";
import { changelogFeed } from "./shared/feed";

export default defineConfig(async ({ command }): Promise<import("vite").UserConfig> => {
  const replitPlugins = [];
  const isReplit = !!process.env.REPL_ID || !!process.env.REPLIT_DEV_DOMAIN;
  // Dev-only: these inject Replit's beacon/banner/error scripts. Never include
  // them in a production build, even when the build runs inside Replit.
  if (isReplit && command === "serve") {
    try {
      const { cartographer } = await import("@replit/vite-plugin-cartographer");
      const { devBanner } = await import("@replit/vite-plugin-dev-banner");
      const { default: runtimeErrorModal } = await import("@replit/vite-plugin-runtime-error-modal");
      replitPlugins.push(cartographer(), devBanner(), runtimeErrorModal());
    } catch {}
  }

  return {
    plugins: [
      react(),
      // Bake the chat shell's head (title, canonical, robots and markdown
      // sibling) into dist/public/index.html. Cloudflare Pages rewrites this
      // per route at the edge; the baked copy is the fallback.
      {
        name: "marco-seo-inject",
        transformIndexHtml(html: string) {
          return injectMeta(html, "/chat/new");
        },
      },
      {
        name: "drop-onnx-runtime-assets",
        generateBundle(_options, bundle) {
          for (const key of Object.keys(bundle)) {
            if (/ort-wasm.*\.(?:wasm|mjs)$/i.test(key)) delete bundle[key];
          }
        },
      },
      {
        name: "waitimo-agent-files",
        configureServer(server) {
          // Serve the agent files in dev too, so content negotiation and the
          // markdown endpoints can be tested before a production build.
          server.middlewares.use((req, res, next) => {
            const pathname = (req.url ?? "/").split("?")[0];
            const accept = (req.headers.accept ?? "").toLowerCase();
            const send = (contentType: string, body: string) => {
              res.statusCode = 200;
              res.setHeader("Content-Type", contentType);
              res.setHeader("Vary", "Accept");
              res.setHeader("Content-Signal", "search=yes, ai-train=yes, ai-input=yes, use=reference");
              res.setHeader("Access-Control-Allow-Origin", "*");
              res.end(body);
            };
            if (pathname === "/llms-full.txt") return send("text/plain; charset=utf-8", fullAgentMarkdown());
            if (pathname === "/agent.json") return send("application/json; charset=utf-8", `${JSON.stringify(agentManifest(), null, 2)}\n`);
            if (pathname === "/feed.xml") return send("application/rss+xml; charset=utf-8", changelogFeed());
            const wantsMarkdown = pathname.endsWith(".md") || accept.includes("text/markdown");
            if (!wantsMarkdown) return next();
            const markdown = agentMarkdownFor(pathname);
            if (!markdown) return next();
            return send("text/markdown; charset=utf-8", markdown);
          });
        },
        generateBundle() {
          const emit = (fileName: string, source: string) =>
            this.emitFile({ type: "asset", fileName, source });
          for (const path of Object.keys(AGENT_PAGES)) {
            const markdown = agentMarkdownFor(path);
            if (markdown) emit(markdownUrlFor(path).replace(/^\//, ""), markdown);
          }
          emit("llms-full.txt", fullAgentMarkdown());
          emit("agent.json", `${JSON.stringify(agentManifest(), null, 2)}\n`);
          emit("feed.xml", changelogFeed());
        },
      },
      ...replitPlugins,
    ],
    resolve: {
      alias: {
        "@": path.resolve(import.meta.dirname, "client", "src"),
        "@shared": path.resolve(import.meta.dirname, "shared"),
      },
      // Keep React and its renderer on one module instance in dev and preview,
      // including the subpath entry points the app imports directly.
      dedupe: [
        "react",
        "react-dom",
        "react-dom/client",
        "react/jsx-runtime",
        "react/jsx-dev-runtime",
        "wouter",
        "wouter/memory-location",
      ],
    },
    root: path.resolve(import.meta.dirname, "client"),
    optimizeDeps: {
      // Prebundle every dependency used by the initial app shell together.
      // Otherwise Vite changes the browser hash while crawling lazy imports,
      // leaving React and its renderer loaded from different graphs.
      // NOTE: do NOT set `force: true` here. Forcing a full dep re-optimization
      // on every dev-server start races the first page load, which can serve a
      // mix of old and new dep chunks and duplicate React ("Invalid hook call"
      // -> blank screen) until the cache is rebuilt.
      esbuildOptions: {
        // noVNC uses top-level await for optional WebCodecs detection.
        target: "es2022",
      },
      include: [
        // React core
        "react",
        "react-dom",
        "react-dom/client",
        "react/jsx-runtime",
        "react/jsx-dev-runtime",

        // Routing / data / telemetry
        "wouter",
        "wouter/memory-location",
        "@tanstack/react-query",
        "@tanstack/react-query-persist-client",
        "@tanstack/query-sync-storage-persister",

        // UI component libraries (React-consuming)
        "@base-ui/react",
        "@base-ui/react/accordion",
        "@base-ui/react/alert-dialog",
        "@base-ui/react/avatar",
        "@base-ui/react/button",
        "@base-ui/react/checkbox",
        "@base-ui/react/collapsible",
        "@base-ui/react/context-menu",
        "@base-ui/react/dialog",
        "@base-ui/react/drawer",
        "@base-ui/react/input",
        "@base-ui/react/menu",
        "@base-ui/react/merge-props",
        "@base-ui/react/popover",
        "@base-ui/react/preview-card",
        "@base-ui/react/progress",
        "@base-ui/react/radio",
        "@base-ui/react/radio-group",
        "@base-ui/react/scroll-area",
        "@base-ui/react/select",
        "@base-ui/react/separator",
        "@base-ui/react/slider",
        "@base-ui/react/switch",
        "@base-ui/react/tabs",
        "@base-ui/react/toggle",
        "@base-ui/react/toggle-group",
        "@base-ui/react/tooltip",
        "@base-ui/react/use-render",
        "@radix-ui/react-toast",
        "@radix-ui/react-tooltip",
        "recharts",

        // Motion / icons / utils
        "framer-motion",
        "@hugeicons/react",
        "@hugeicons/core-free-icons",
        "lucide-react",
        "class-variance-authority",
        "clsx",
        "dompurify",
        "marked",
        "tailwind-merge",
        "tailwindcss-animate",
        "zod",
        "drizzle-orm/pg-core",
        "drizzle-zod",
      ],
    },
    build: {
      target: "es2022",
      outDir: path.resolve(import.meta.dirname, "dist/public"),
      emptyOutDir: true,
    },
    server: {
      fs: {
        strict: true,
        deny: ["**/.*"],
      },
    },
  };
});
